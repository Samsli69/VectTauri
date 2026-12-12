# 08 — Papiers et littérature scientifique applicables à VectTauri

*Sous-agent recherche WEB + littérature. Aucun code modifié. Sources : arXiv (pages vérifiées par webfetch), sites officiels des projets, documentations techniques. Les chiffres cités proviennent des résumés officiels sauf mention « secondaire ».*

## Contexte VectTauri (pour situer chaque application)

D'après `README.md` (§« Ce que fait VectTauri », l.40-98 ; « Recherche », l.105-133) : mémoire longue RP sur des milliers de messages. Pipeline : (1) LLM **EventBase** lit la conversation par fenêtres ; (2) extraction de 0/n événements structurés (`event_type`, `importance`, `text`, `DateTime`, `cause`, `result`, `characters/locations/items/concepts/sub_tags/keywords/open_threads`, `should_persist`) ; (3) stockage vectoriel **Standard/Vectra** ou **Qdrant** ; (4) à chaque réponse, retrieval + injection dans le prompt. Autour : Summarizer Injection (N derniers événements toujours présents), Ghosting (retirer les vieux messages déjà lus), Agent Mode (petit LLM planifiant des recherches, Qdrant), StoryArc (fils narratifs reliant les événements), LoreBase (choix LLM d'entrées lorebook), Entity-Lore (fiche lorebook auto par personnage récurrent), Story State (note courte situation actuelle), Core Facts (événements épinglés toujours injectés), Last retrieval (traçabilité injecté/écarté). Recherche hybride : similarité vectorielle + BM25 + filtres + re-rank pondéré (similarité, importance, persistance, fraîcheur), en trois chemins A1 (Standard+BM25), A2 (Standard+Hybrid, RRF navigateur), A3 (Qdrant natif, RRF serveur, re-rank serveur ≥1.13).

**Contrainte prioritaire de cet audit : applicable dans un navigateur/WebView sans serveur supplémentaire.** On distingue donc : (a) algorithme pur JS sur les événements déjà stockés (coût ~0 serveur, latence ms) ; (b) appel LLM supplémentaire via l'API déjà utilisée par EventBase/Agent Mode (coût tokens, pas d'infrastructure) ; (c) modèle local navigateur via transformers.js/WebGPU (téléchargement modèle, latence/CPU) ; (d) fonctionnalité Qdrant native déjà optionnelle. Les options (c) sont signalées comme coûteuses.

---

## 1. GraphRAG (Microsoft) — résumés de communautés

**Citation.** Edge et al., *From Local to Global: A Graph RAG Approach to Query-Focused Summarization*, arXiv:2404.16130, 2024 (rév. 2025). https://arxiv.org/abs/2404.16130 — code : https://github.com/microsoft/graphrag

**Idée centrale (3 lignes).** Le RAG classique échoue sur les questions « globales » (« quels sont les thèmes du corpus ? ») car aucun chunk isolé ne contient la réponse : c'est une tâche de résumé centré sur la requête. GraphRAG construit d'abord un graphe d'entités/relations extrait par LLM, le découpe en communautés (Leiden), et pré-génère un résumé par communauté. À la requête, chaque résumé produit une réponse partielle, puis un second passage synthétise le tout ; gains de complétude/diversité démontrés sur corpus ~1M de tokens.

**Application VectTauri.** *Module : StoryArc + Story State + compaction.* VectTauri a déjà les briques : `characters/locations/concepts` par événement = nœuds gratuits (pas de ré-extraction). Construire le graphe entités↔événements, communautés = regroupement par fil narratif/personnage/lieu (détection Leiden en JS pur sur quelques milliers de nœuds, ou simple heuristique : composantes par entité pivot). Pré-générer (en passe « sleep », voir §8) un **résumé de communauté** injectable : c'est exactement un Story State enrichi et hiérarchique (résumé par arc, pas seulement global). À la requête globale (« où en sont les intrigues ouvertes ? »), récupérer les résumés de communautés plutôt que des événements bruts. *Gain attendu :* réponse aux questions de synthèse multi-événements, aujourd'hui le point faible d'un top-k vectoriel. *Coût/complexité :* moyen — 1 appel LLM par communauté en arrière-plan, stockage de résumés versionnés. *Risque :* résumés datés/incohérents si non régénérés ; dérive de résumé en résumé (perte de détails vérifiables) — toujours garder les événements sources citables.

**Métrique.** Jeu de questions « globales/synthèse » écrites à la main sur une conversation RP réelle (30-50 q.) : complétude jugée (LLM-juge ou humain) avec/sans résumés de communautés, à budget tokens injectés égal.

## 2. LightRAG — retrieval double niveau, incrémental

**Citation.** Guo et al., *LightRAG: Simple and Fast Retrieval-Augmented Generation*, arXiv:2410.05779, 2024 (EMNLP 2025 Findings). https://arxiv.org/abs/2410.05779

**Idée centrale.** Même famille graphe que GraphRAG mais version légère : la requête est décomposée par LLM en mots-clés **bas niveau** (entités précises → faits) et **haut niveau** (thèmes → relations). Double recherche (vecteurs entités + vecteurs relations) puis parcours de graphe, avec mise à jour incrémentale bon marché à chaque nouvel événement — pas de reconstruction globale.

**Application VectTauri.** *Module : retrieval A1/A2/A3 + Agent Mode.* C'est la version « navigateur » de GraphRAG : (1) requête haut/bas niveau = deux formulations de recherche (cohérent avec Agent Mode qui planifie déjà plusieurs angles) ; (2) les « relations » VectTauri existent implicitement (`cause/result/open_threads`, co-occurrence personnages) — stocker des vecteurs d'entités (fiches Entity-Lore) en plus des vecteurs d'événements et chercher des deux côtés. L'incrémentalité colle au flux RP (fenêtres ajoutées en continu). *Gain :* rappel sur questions à la fois factuelles (« l'adresse de… ») et thématiques (« les trahisons passées ») dans un même mécanisme. *Coût :* faible-moyen (1 petit appel LLM de décomposition de requête, réutilisable en cache). *Risque :* décomposition erronée qui éloigne de la requête brute — garder la requête originale comme troisième bras RRF.

**Métrique.** Recall@k et nDCG@10 sur questions RP étiquetées par type (factuel vs thématique) ; comparer bras unique vs double niveau à k égal.

## 3. HippoRAG / HippoRAG 2 — PageRank personnalisé sur graphe d'événements

**Citations.** Jiménez Gutiérrez et al., *HippoRAG: Neurobiologically Inspired Long-Term Memory for Large Language Models*, arXiv:2405.14831, 2024 (NeurIPS). https://arxiv.org/abs/2405.14831 — *From RAG to Memory: Non-Parametric Continual Learning for LLMs* (HippoRAG 2), arXiv:2502.14802, 2025 (ICML). https://arxiv.org/abs/2502.14802

**Idée centrale.** S'inspire de la théorie hippocampique : les passages sont reliés à des nœuds de phrases/entités dans un graphe ; à la requête, un **Personalized PageRank (PPR)** démarre des nœuds correspondants et diffuse vers les passages voisins — ce qui retrouve des informations associatives à plusieurs sauts qu'un embedding seul rate. HippoRAG 2 ajoute des nœuds « passages » explicites, une intégration dense+sparse et un usage LLM en ligne ; +7 % relatif sur les tâches de mémoire associative vs meilleur modèle d'embedding, sans perdre sur le factuel (le défaut des approches graphe précédentes).

**Application VectTauri — *strong accept*, c'est l'application la plus directement transposable.** *Module : retrieval (A1/A2/A3), en post-divulgation après RRF.* Les événements VectTauri sont déjà des triplets exploitables : nœuds = événements + entités (`characters/locations/items/concepts`), arêtes = appartenance + cooccurrence + `cause→result` + liens StoryArc. Algorithme précis, 100 % navigateur : après le top-k RRF habituel, lancer un PPR (power iteration ~20-30 itérations, amortissement 0,85, téléportation sur les scores RRF/BM25 normalisés des graines) sur le graphe local (quelques milliers de nœuds : trivial en JS, <50 ms). Les événements à 2 sauts des graines (même personnage, même lieu, cause/effet) remontent dans le classement. *Gain attendu :* questions multi-sauts typiques du RP (« pourquoi X se méfie-t-il de Y ? » → événement graine + événement ancien qui explique). *Coût :* faible (aucun LLM, aucun serveur ; graphe maintenu incrémentalement à l'extraction). *Risque :* diffusion vers des nœuds trop génériques (lieu très fréquent) — pondérer les arêtes par IDF d'entité et plafonner la contribution PPR (ex. ≤30 % du score final), sinon régression factuelle documentée dans HippoRAG 1.

**Métrique.** Sur benchmark RP maison (§11-12) : précision des questions **multi-hop/associatives** avant/après PPR ; vérifier qu'il n'y a pas de régression sur le factuel (single-hop) — c'est exactement le compromis mesuré par HippoRAG 2. Mesurer aussi la latence du PPR en navigateur sur 5 000 événements.

## 4. RAPTOR — arbre de résumés récursifs

**Citation.** Sarthi et al., *RAPTOR: Recursive Abstractive Processing for Tree-Organized Retrieval*, arXiv:2401.18059, 2024 (ICLR). https://arxiv.org/abs/2401.18059

**Idée centrale.** Clusteriser récursivement les embeddings de chunks (GMM sur UMAP), résumer chaque cluster par LLM, recommencer sur les résumés : on obtient un arbre multi-niveaux d'abstraction. Au retrieval, on peut chercher à n'importe quel niveau. +20 points de précision absolue sur QuALITY avec GPT-4 dans leur protocole.

**Application VectTauri.** *Module : compaction + Summarizer Injection.* VectTauri refuse le résumé en cascade unique (dégradation à chaque passe) — RAPTOR y répond proprement : les événements restent la source, les **résumés de clusters d'événements** (par arc/personnage/période) deviennent des nœuds supplémentaires indexés, jamais des remplacements. En pratique plus simple que GMM/UMAP : clustering par entité/fil StoryArc déjà structuré, résumé LLM par cluster en passe de consolidation, réinjection quand la requête est large. *Gain :* synthèse intermédiaire entre l'événement brut et le Story State global. *Coût :* moyen (appels LLM batch par cluster, à découper en tâches annulables). *Risque :* duplication avec StoryArc/Story State existants — ne vaut que si on lui donne un niveau d'abstraction distinct (par arc), sinon décoratif.

**Métrique.** Questions de synthèse intermédiaire (« que s'est-il passé avec la guilde ? ») : qualité de réponse à tokens injectés égaux, avec/sans nœuds de clusters.

## 5. Mem0 / Mem0g — extraction, consolidation ADD/UPDATE/DELETE, graphe optionnel

**Citation.** Chhikara et al., *Mem0: Building Production-Ready AI Agents with Scalable Long-Term Memory*, arXiv:2504.19413, 2025 (ECAI 2025). https://arxiv.org/abs/2504.19413

**Idée centrale.** Pipeline en deux temps : extraction LLM de faits saillants depuis chaque échange, puis **consolidation** par un second LLM qui décide, face aux mémoires existantes similaires, d'ADD / UPDATE / DELETE / NOOP. Mem0g ajoute un graphe de triplets (sujet-relation-objet). Sur LoCoMo : +26 % relatif de score LLM-juge vs la mémoire OpenAI comparée, ~2 % de plus pour la variante graphe, et surtout **91 % de latence p95 en moins et >90 % de tokens économisés vs full-context** (résumé officiel).

**Application VectTauri.** *Module : EventBase extraction/compaction — directement pertinent car VectTauri fait déjà l'équivalent d'« extraction », mais pas la consolidation adversariale.* Deux transferts précis : (1) **opérations de consolidation référencées** : quand un nouvel événement contredit/replace un ancien (même entité, même attribut : lieu de résidence, statut de relation, possession d'objet), l'événement dit `EventBase` décide explicitement UPDATE/DELETE/NOOP au lieu de laisser deux faits contradictoires coexister et injecter les deux. VectTauri a déjà `should_persist` et l'importance ; il manque la sémantique de remplacement. (2) Leçon d'architecture : Mem0 montre que la variante graphe n'apporte que ~+2 % — donc **ne pas construire un graphe complet** pour ce bénéfice seul ; le PPR du §3 (léger) prime. *Gain :* moins de contradictions injectées, moins de tokens. *Coût :* moyen (un appel LLM de consolidation par fenêtre, ou par lots en consolidation différée). *Risque :* suppressions erronées (fausse contradiction) — journaliser chaque DELETE (Last retrieval le rend visible) et privilégier l'invalidation temporelle (§10) à la suppression dure.

**Métrique.** Taux de contradictions dans les événements injectés (annotation manuelle/LLM-juge sur échantillon) ; tokens injectés par réponse à rappel constant ; questions de type « knowledge update » (§12).

> ⚠️ Écart à noter : les pages marketing Mem0 2026 annoncent des scores LoCoMo ~92 % très supérieurs à ceux du papier 2025 (~67-68 %). Protocoles/juges différents : ne retenir que le papier pour décider.

## 6. A-MEM — réseau Zettelkasten auto-évolutif

**Citation.** Xu et al., *A-MEM: Agentic Memory for LLM Agents*, arXiv:2502.12110, 2025 (NeurIPS 2025). https://arxiv.org/abs/2502.12110

**Idée centrale.** Chaque mémoire devient une « note » riche (description contextuelle, mots-clés, tags) ; à l'arrivée d'une note, le système cherche ses voisines, crée des liens, et **modifie les notes anciennes** pour refléter la nouvelle compréhension (« memory evolution »). Réseau de connaissances intermétitable plutôt que graphe figé.

**Application VectTauri.** *Module : Entity-Lore + StoryArc.* VectTauri a déjà les notes (événements) et les fiches (Entity-Lore) ; le transfert utile est l'**évolution** : quand un événement majeur arrive sur un personnage, mettre à jour sa fiche Entity-Lore et ses liens StoryArc au lieu de seulement empiler. Algorithme précis : à l'extraction, retrouver les k événements voisins (cosine déjà calculé), demander au LLM EventBase des liens typés (`élève-`, `contredit`, `cause`) et une réécriture des attributs touchés. *Gain :* fiches d'entités qui restent fraîches (aujourd'hui risque de fiche figée au premier RP). *Coût :* moyen-élevé si fait à chaque fenêtre (appels LLM en cascade) — à faire en consolidation différée par lots (§8). *Risque :* dérive cumulative des réécritures ; garder l'événement source comme vérité terrain, la fiche n'étant qu'un index.

**Métrique.** Fraîcheur des fiches : questions « état actuel de X » (possessions, relations, localisation) en fin de longue conversation RP ; taux d'attributs périmés dans Entity-Lore.

## 7. MemoryOS — hiérarchie court/moyen/long terme façon OS

**Citation.** Kang et al., *Memory OS of AI Agent* (MemoryOS), arXiv:2506.06326, 2025 (EMNLP 2025). https://arxiv.org/abs/2506.06326

**Idée centrale.** Trois niveaux façon système d'exploitation : mémoire courte (session), moyenne (chaînes de dialogue), longue (personnelle). Promotion court→moyen par FIFO sur chaînes, moyen→long par pages segmentées ; retrieval adaptatif selon le niveau. +49,11 % de F1 et +46,18 % de BLEU-1 vs leurs baselines sur LoCoMo/GPT-4o-mini (chiffres du résumé ; baselines limitées, à relativiser).

**Application VectTauri.** *Module : Ghosting + Summarizer + Core Facts — transfert de vocabulaire et de politique, pas de code.* Correspondance presque 1:1 : fenêtre récente = court terme (déjà dans le chat/Ghosting), N derniers événements = moyen terme (Summarizer Injection), EventBase complète + Core Facts = long terme. Le gain concret serait une **politique de promotion explicite** : décider quels événements montent en Core Facts / persistent (aujourd'hui `should_persist` + importance, heuristiques) selon récence + réutilisation (souvent ré-injectés = promus) + importance — c'est la « page » de MemoryOS. *Coût :* faible (métadonnées + seuils). *Risque :* sur-ingénierie si la correspondance reste cosmétique.

**Métrique.** Tokens moyens injectés par réponse à qualité constante ; rappel des questions portant sur des faits anciens très réutilisés.

## 8. MemGPT/Letta et « sleep-time compute » — consolidation hors ligne

**Citations.** Packer et al., *MemGPT: Towards LLMs as Operating Systems*, arXiv:2310.08560, 2023. https://arxiv.org/abs/2310.08560 — Lin et al., *Sleep-time Compute: Beyond Inference Scaling at Test-time*, arXiv:2504.13171, 2025. https://arxiv.org/abs/2504.13171 ; blog Letta : https://letta.com/blog/sleep-time-compute

**Idée centrale.** MemGPT : gérer la fenêtre de contexte comme une mémoire virtuelle (tiers rapide/lent, pagination, interruptions) — le LLM décide lui-même quoi garder. Sleep-time compute (Letta) : utiliser le temps mort pour **anticiper** les questions et pré-calculer des représentations utiles ; ~5× de calcul au moment de la requête en moins à précision égale sur leurs tâches, +13-18 % en scalant le temps de sommeil. Letta applique ce principe aux agents mémoire : un agent « dormeur » réécrit les blocs mémoire entre les tours.

**Application VectTauri — *strong accept* sous forme adaptée.** VectTauri n'a pas de serveur, mais il a du temps mort : entre deux réponses de l'utilisateur RP, ou à la fermeture de session. Transférer : (1) **passe de consolidation différée** (déclenchée idle/avant fermeture, annulable, par lots) : liens StoryArc, réécriture Entity-Lore (cf. A-MEM §6), résumés de communautés/clusters (cf. GraphRAG §1, RAPTOR §4), déduplication d'entités (§18), consolidation ADD/UPDATE/DELETE (cf. Mem0 §5) — tout ce qui est trop coûteux par fenêtre bascule là. (2) **Requêtes anticipées** au sens strict serait spéculatif en RP (les questions sont libres) : ne pas pré-calculer de réponses, mais pré-calculer des **structures** (fiches, clusters, liens) — c'est le « sleep-time » réaliste pour VectTauri. *Coût :* moyen (ordonnancement + annulation + journal). *Risque :* appels LLM pendant que l'utilisateur attend s'il n'est pas strictement différé ; coût tokens invisible — plafonner et journaliser (Last retrieval / log).

**Métrique.** Latence perçue par tour (inchangée vs avant) ; qualité des questions de synthèse/multi-hop après consolidation vs sans ; coût tokens de consolidation par 1 000 messages.

## 9. MemoryBank — courbe d'oubli d'Ebbinghaus

**Citation.** Zhong et al., *MemoryBank: Enhancing Large Language Models with Long-Term Memory*, arXiv:2305.10250, 2023 (AAAI 2024). https://arxiv.org/abs/2305.10250

**Idée centrale.** Chaque mémoire a une force qui décroît exponentiellement avec le temps écoulé (courbe d'Ebbinghaus) ; être réutilisée **renforce** la mémoire et ralentit l'oubli. Décroissance douce plutôt que suppression binaire.

**Application VectTauri.** *Module : re-rank « fraîcheur » (déjà présent) — à formaliser.* VectTauri pondère déjà la fraîcheur, mais probablement en décroissance simple. Transférer la forme précise : `score_temps = exp(-Δt / τ)` modulée par `importance` (τ proportionnel à l'importance : un fait majeur survit plus longtemps), et **renforcement à l'injection** : chaque fois qu'un événement est réellement injecté/réutilisé, sa demi-vie augmente (comme MemoryBank). Attention RP : le temps pertinent est le **temps narratif** (`DateTime` de l'événement, déjà présent) autant que le temps réel de session. *Gain :* le re-rank cesse d'oublier mécaniquement les événements anciens-mais-centraux (intrigues de fond). *Coût :* très faible (2 métadonnées par événement). *Risque :* si τ trop long, bruit ancien ; calibrer sur le benchmark maison.

**Métrique.** Rappel par ancienneté : précision des questions sur faits anciens (>500 messages) avant/après ; sensibilité à τ (courbe).

## 10. Zep / Graphiti — graphe temporel bi-temporel (validité des faits)

**Citations.** Rasmussen et al., *Zep: A Temporal Knowledge Graph Architecture for Agent Memory*, arXiv:2501.13956, 2025. https://arxiv.org/abs/2501.13956 — Graphiti : https://github.com/getzep/graphiti

**Idée centrale.** Chaque fait/relation porte quatre temps (créé, valide depuis, valide jusqu'à, invalidé) : quand une information est remplacée, l'ancien fait est **invalidé, pas supprimé** ; on peut demander « vrai maintenant » ou « vrai à l'époque X ». Le papier (fournisseur, à lire avec prudence) revendique 94,8 % vs 93,4 % (MemGPT) sur DMR et jusqu'à +18,5 % de précision / −90 % de latence sur LongMemEval vs leurs baselines.

**Application VectTauri — *strong accept* (version allégée).** *Module : schéma d'événement + retrieval + Core Facts.* VectTauri a `DateTime` mais pas de fin de validité : deux événements contradictoires (« X habite à Y » puis « X a déménagé à Z ») peuvent être injectés ensemble. Transfert précis et navigateur-compatible : ajouter `valid_from` (= DateTime existant), `valid_to`/`invalidated_by` renseignés par la consolidation Mem0 (§5) quand un fait remplace un autre. Au retrieval : bonus si `valid_to` absent, malus fort si invalidé — **sans jamais supprimer** (l'historique reste interrogeable pour « à l'époque où… », vital en RP). Pas besoin du moteur Graphiti serveur : ce sont 2 champs + 1 filtre de score. *Gain :* cohérence temporelle, fin des contradictions injectées. *Coût :* faible. *Risque :* invalidations fausses positives — exiger une confiance haute et journaliser.

**Métrique.** Questions de type « knowledge update » et « temporal reasoning » (§12) ; taux de paires contradictoires co-injectées.

## 11. LoCoMo — benchmark conversationnel très long terme

**Citation.** Maharana et al., *LoCoMo: Evaluating Very Long-Term Conversational Memory of LLM Agents*, arXiv:2312.17487, 2024. https://arxiv.org/abs/2312.17487 ; site : https://snap-research.github.io/locomo/

**Idée centrale.** 10 conversations très longues (~300 tours en moyenne annoncée, jusqu'à ~35 sessions), questions annotées en cinq catégories : single-hop, multi-hop, raisonnement temporel, connaissance ouverte (open-domain), adversariales (sans réponse — teste l'abstention). C'est le benchmark sur lequel Mem0/MemoryOS/A-MEM se comparent.

**Application VectTauri.** *Module : évaluation (nouveau harnais).* Ne pas lancer LoCoMo tel quel (dialogues analytics ≠ RP), mais **importer sa taxonomie de questions** pour construire le benchmark RP maison (§12) : mêmes 5 catégories transposées (« pourquoi X fait-il Y maintenant ? » = multi-hop ; « que portait X lors de… » = temporel ; question piège sur fait jamais établi = adversariale). *Gain :* VectTauri n'a aujourd'hui aucune mesure de régression retrieval — c'est le prérequis de toutes les autres fiches. *Coût :* faible-moyen (50-200 questions annotées une fois). *Risque :* LoCoMo est critiqué pour des juges variables et des scores qui bougent selon le protocole — fixer UN juge et un prompt figés.

**Métrique.** Le benchmark lui-même : précision par catégorie + Recall@k des événements « or » annotés.

## 12. LongMemEval — cinq capacités, et recettes concrètes indexing/retrieval/reading

**Citation.** Wu et al., *LongMemEval: Benchmarking Chat Assistants on Long-Term Interactive Memory*, arXiv:2410.10813, 2024 (ICLR 2025). https://arxiv.org/abs/2410.10813

**Idée centrale.** 500 questions dans des historiques longs, cinq capacités : extraction d'information, raisonnement multi-session, **mise à jour de connaissances**, **raisonnement temporel**, **abstention** ; les systèmes testés perdent ~30 % de précision en interaction soutenue. Le papier décompose le système en indexing/retrieval/reading et propose trois recettes transférables : décomposition en sessions (granularité), **expansion de clés par faits** à l'indexation, **expansion de requête sensible au temps**.

**Application VectTauri — recettes directement actionnables, *strong accept* pour l'indexation.** (1) *Fact-augmented key expansion* → à l'extraction EventBase, enrichir les `keywords`/le texte indexé de formes alternatives (alias d'entité résolus §18, paraphrases courtes, noms dans d'autres langues du RP) : VectTauri fusionne déjà `concepts` dans `keywords`, c'est le même esprit, à étendre aux alias. (2) *Time-aware query expansion* → si la requête contient une référence temporelle (« la semaine dernière dans l'histoire », « avant le duel »), borner le retrieval par `DateTime`/`valid_*` avant le scoring. (3) *Abstention* → quand le meilleur score est sous un seuil, injecter explicitement « aucun souvenir pertinent » plutôt que du bruit (le LLM doit pouvoir dire « je ne m'en souviens pas »). Les catégories temporel/update/abstention deviennent les axes du benchmark maison du §11. *Coût :* faible. *Risque :* expansion qui dilue la précision — mesurer Recall@k et précision séparément.

**Métrique.** Précision par capacité (les 5) ; taux d'hallucination sur questions adversariales avant/après seuil d'abstention.

## 13. HyDE et réécriture de requête

**Citation.** Gao et al., *Precise Zero-Shot Dense Retrieval without Relevance Labels* (HyDE), arXiv:2212.10496, 2022. https://arxiv.org/abs/2212.10496

**Idée centrale.** Une courte requête ressemble peu à sa réponse : le LLM génère un document hypothétique (une fausse réponse plausible), on embedde ce document et on cherche ses voisins réels — l'embedding « gomme » les détails faux et garde le motif de pertinence. HyDE bat le dense retriever non-supervisé de référence et égale des modèles entraînés.

**Application VectTauri.** *Module : retrieval, bras dense.* En RP, la requête est souvent un message d'action/dialogue (« je lui tends la lettre ») très éloigné du texte d'un événement ancien (« Tav remet la lettre scellée à… »). Variante légère adaptée : générer **une phrase d'événement hypothétique** (« X remet Y à Z dans le lieu L ») via le petit LLM déjà utilisé (Agent Mode, gratuit côté infra), l'embedder, et l'ajouter comme bras supplémentaire au RRF — jamais en remplacement de la requête brute. *Gain attendu :* rappel sur requêtes narratives indirectes. *Coût :* 1 appel LLM par tour (à mettre en option, désactivable, caché si A2 rapide visé). *Risque :* hypothèse trompeuse qui tire vers un mauvais voisinage ; mitigé par RRF multi-bras et le fait de garder BM25 (mots exacts) en parallèle. HyDE n'a de sens que là où le dense est l'index principal.

**Métrique.** Recall@10 sur questions « indirectes » du benchmark maison, bras HyDE on/off à k égal ; latence ajoutée par tour.

## 14. SPLADE et sparse appris vs BM25/dense — à mettre en perspective

**Citations.** Formal et al., SPLADE (SIGIR 2021/2022), code et résultats BEIR : https://github.com/naver/splade — synthèse secondaire des chiffres BEIR : https://balazscsorba.com/blog/splade-learned-sparse-retrieval (à citer comme secondaire). RRF : documentation OpenSearch, https://docs.opensearch.org/latest/vector-search/ai-search/hybrid-search/rrf

**Idée centrale.** SPLADE apprend des vecteurs sparse (poids sur le vocabulaire) qui combinent expansion sémantique et index inversé : sur 13 jeux BEIR, SPLADE++ atteindrait ~50,5 nDCG@10 contre ~43,7 pour BM25, et la somme SPLADE++ + BM25 ~52,1 (chiffres secondaires). Le RRF, lui, fusionne des classements sans scores comparables, au prix documenté d'environ −3,86 % de nDCG@10 vs fusion par scores sur 6 jeux BEIR (OpenSearch), mais avec une robustesse/calibration nulles à régler.

**Application VectTauri.** *Verdict nuancé.* SPLADE exige un modèle BERT-like **par événement et par requête** : en navigateur (transformers.js) c'est un téléchargement de modèle + latence CPU par requête, disproportionné pour un gain BEIR mesuré sur corpus web — **décoratif pour A1/A2** tant qu'un embedding API dense existe déjà. En revanche deux transferts à coût nul : (1) **l'expansion lexicale à l'indexation** (esprit SPLADE, implémentation LLM) : EventBase ajoute au texte indexé des synonymes/alias du monde RP (le faire dans le prompt d'extraction, zéro modèle local) ; (2) **le choix RRF vs somme pondérée** : VectTauri fait déjà les deux selon A1/A2/A3 — le papier OpenSearch suggère de mesurer, sur le benchmark maison, si la somme pondérée calibrée bat le RRF, et de ne garder le RRF que là où les scores sont incomparables (dense vs BM25 brut). Qdrant A3 couvre déjà le sparse natif côté serveur.

**Métrique.** nDCG@10 / Recall@k BM25-seul vs BM25+expansion vs dense-seul vs hybrides, par chemin A1/A2/A3.

## 15. Rerankers cross-encoder — puissants mais chers en local

**Citations.** Doctrine d'usage deux-étages (recall bi-encoder → rerank cross-encoder) : https://arxiv.org/html/2305.11744v1 (inference-time relevance feedback). Coût on-device documenté : https://arxiv.org/html/2510.15620 (sélection sémantique on-device : un cross-encoder 0,6 Md sur 20 candidats → ~5,7 s et ~1,2 Go mesurés dans leur protocole).

**Idée centrale.** Un cross-encoder lit requête+document ensemble : bien meilleur juge de pertinence fine (négations, rôles, temps) qu'un bi-encoder, mais son coût croît linéairement avec le nombre de paires — d'où l'architecture standard retrieve-large puis rerank-peu.

**Application VectTauri.** *Module : re-rank final.* Le re-rank actuel est une somme pondérée de signaux (similarité/importance/fraîcheur/persistance) : il ne peut pas juger « cet événement répond-il, oui/non, à ce message ? » ni détecter une contradiction. Deux options classées par coût navigateur : (a) **juge LLM en dernier ressort** : Agent Mode / petit LLM reçoit les ~15 candidats et la requête, produit un top-k ordonné — 1 appel, déjà dans l'infrastructure, latence acceptable en RP (pas de contrainte temps réel) ; (b) **cross-encoder local transformers.js** (ex. ms-marco-MiniLM) sur ≤20 candidats : faisable (~secondes sur CPU selon la littérature on-device) mais téléchargement de modèle et variabilité mobile — à réserver en option expérimentale. *Gain :* précision fine, surtout sur questions à négation/temporalité (« avant que X ne parte »). *Risque :* (a) coût tokens par tour ; (b) latence/batterie en WebView.

**Métrique.** Précision@k et nDCG avec/sans rerank sur le benchmark maison ; latence p95 par tour ; coût tokens/tour.

## 16. MMR / DPP — diversification des événements injectés

**Citations.** Carbonell & Goldstein, *The Use of MMR, Diversity-Based Reranking and Summarization*, 1998. https://www.cs.cmu.edu/~jgc/publication/The_Use_MMR_Diversity_Based_LTMIR_1998.pdf — DPP : synthèse technique https://mixpeek.com/guides/diversity-aware-retrieval-mmr-dpp

**Idée centrale.** MMR sélectionne gloutonnement : à chaque pas, le candidat qui maximise `λ·pertinence − (1−λ)·similarité aux déjà sélectionnés`. Les DPP formalisent la diversification probabiliste. Objectif : éviter 8 événements quasi identiques qui saturent le prompt.

**Application VectTauri — *strong accept*, coût quasi nul.** *Module : sélection finale avant injection (tous chemins).* VectTauri injecte un budget d'événements par tour ; sans diversification, une intriguedense produit des doublons proches (même scène racontée 3 fois) et expulse des fils secondaires. MMR en JS pur sur les candidats déjà embeddés : O(k·n·d), négligeable à n≤200. λ ~0,7 à calibrer. DPP inutile ici (coût/complexité sans bénéfice démontré à cette échelle). *Gain :* couverture d'intrigues à budget tokens constant — c'est le problème « lost in the middle »/redondance bien connu des prompts longs. *Risque :* MMR peut expulser le 2e événement d'une chaîne causale nécessaire (cause + conséquence proches) — protéger les paires `cause/result` liées par StoryArc.

**Métrique.** Diversité effective (similarité moyenne intra-injectés) et précision par catégorie de questions à budget constant ; taux de questions multi-fil réussies.

## 17. Ragas — mesurer le RAG, pas seulement le retrieval

**Citation.** Ragas, documentation des métriques : https://docs.ragas.io/en/stable/concepts/metrics/available_metrics/

**Idée centrale.** Évaluer séparément : *context recall/precision* (a-t-on récupéré/mis de côté le bon contexte ?), *faithfulness* (la réponse est-elle supportée par le contexte ?), *answer relevancy*. Un système peut avoir un excellent retrieval et une mauvaise génération, ou l'inverse — d'où la séparation.

**Application VectTauri.** *Module : Last retrieval + harnais d'évaluation.* VectTauri possède déjà l'équivalent manuel de context precision/recall visibles (Last retrieval : injecté/écarté et pourquoi). Transférer deux métriques adaptées RP : (1) **recall de contexte sur faits or** (benchmark §11) ; (2) **faithfulness narrative** : la réponse du LLM RP contient-elle des affirmations sur le passé contredites par les événements injectés (contradiction + souvenir inventé) ? Implémentation réaliste : échantillon hebdomadaire jugé par LLM-juge hors ligne, pas en production par tour. *Gain :* toute optimisation des §3/13/14/15/16 devient mesurable plutôt qu'impressionniste. *Coût :* faible hors ligne. *Risque :* LLM-juge biaisé — ancrer sur des questions à réponse vérifiable (faits datés, possessions) plutôt que sur la qualité littéraire.

**Métrique.** Ces métriques elles-mêmes : faithfulness (taux d'affirmations non supportées), context recall@k sur faits or.

## 18. Entités : résolution, alias, coréférence — le maillon faible silencieux

**Citations.** Neo4j Agent Memory, *Entity resolution and deduplication* : https://neo4j.com/labs/agent-memory/explanation/resolution-deduplication/ — guide pratique (aliases, dérive de type, mentions hors contexte) : https://helix-db.com/content/guides/entity-resolution-for-knowledge-graphs-built-by-an-llm

**Idée centrale.** L'extraction LLM par fenêtres fragmente les identités : « Commandeur Voss », « Voss », « le commandeur » deviennent trois entités ; les fiches, le graphe et le retrieval par nom se dégradent silencieusement. La résolution combine normalisation de chaîne, similarité d'embedding et arbitrage LLM pour les paires restantes (~1-5 % des cas durs).

**Application VectTauri — *strong accept*, probablement le meilleur retour/coût.** *Module : EventBase (entrée) + Entity-Lore.* Le schéma 1.4 distingue déjà `title` en `sub_tags`, mais rien ne canonise : trois formes du même nom = trois fiches et un graphe éclaté (ceci sabote aussi le PPR §3 et LightRAG §2, qui supposent des nœuds stables). Algorithme navigateur à trois passes : (1) normalisation déterministe (minuscules, accents, titres honorifiques retirés en clé secondaire) ; (2) regroupement par similarité d'embedding des fiches + cooccurrence ; (3) arbitrage LLM **en consolidation différée** (§8) pour les paires ambiguës. Stocker `canonical_id` + liste d'alias sur l'entité ; l'expansion d'indexation du §12 utilise les alias. *Gain :* fiches complètes, retrieval par nom fiable, graphe utile. *Coût :* faible (passes 1-2) à moyen (pass 3). *Risque :* fusions fausses (« la Reine des Marées » titre vs personne) — le schéma `sub_tags:title` doit bloquer les fusions inter-types.

**Métrique.** Nombre d'entités canoniques vs mentions ; rappel des questions par nom propre avant/après ; exemples manuels de fusions/séparations vérifiés sur une conversation réelle.

## 19. Taxonomie cognitive : épisodique / sémantique / prospective — relire les modules existants

**Citations.** Distinction cognitive reprise par les frameworks mémoire (CoALA : working/épisodique/sémantique/procédurale) : synthèse https://aiagentmemory.org/articles/ai-agents-memory-types — analyse critique récente https://arxiv.org/html/2602.19320v1 (*Anatomy of Agentic Memory*, taxonomie et limites d'évaluation ; préprint à traiter avec prudence).

**Idée centrale.** Mémoire **épisodique** : ce qui s'est passé, daté, situé (les événements VectTauri). **Sémantique** : ce qui est vrai du monde/personnages, intemporel ou durable (fiches Entity-Lore, faits de lore). **Prospective** : intentions, fils ouverts, engagements (« ne pas oublier de… ») — `open_threads` de VectTauri, sous-exploités.

**Application VectTauri.** *Module : injection (politique par type).* Aujourd'hui tout est injecté dans le même sac pondéré. Transférer une politique différenciée : épisodique = retrieval classique ; sémantique = fiches toujours disponibles (Entity-Lore/Core Facts) priorisées quand la requête est générique ; prospective = `open_threads` résolus/ouverts injectés avec un bonus quand la scène courante les réactive (mêmes entités). C'est un changement de pondération et d'étiquetage, pas d'architecture. *Gain :* moins d'événements bruts bruyants quand une fiche suffit ; fils narratifs qui reviennent au bon moment. *Coût :* très faible. *Risque :* rhétorique cognitive sans effet si les étiquettes ne changent aucune décision — mesurer.

**Métrique.** Questions « que doit encore X à Y ? » (`open_threads`) et questions d'état général d'un personnage, avant/après politique différenciée.

---

## Hiérarchie synthétique (lecture décisionnelle)

### Strong accept — implémenter en premier (navigateur, coût faible, mesurable)

1. **Benchmark RP maison par catégories LoCoMo/LongMemEval** (§11-12) + métriques Ragas adaptées (§17). Prérequis : sans lui, rien d'autre n'est vérifiable. Livrable : 100-200 questions or + Recall@k / précision par catégorie (factuel, multi-hop, temporel, update, abstention).
2. **Résolution d'entités / canonicalisation** (§18) : normalisation + alias + `canonical_id`, arbitrage en consolidation différée.
3. **PPR léger post-RRF sur graphe d'événements** (§3, HippoRAG 2) : JS pur, bonus plafonné, IDF d'entité.
4. **MMR avant injection** (§16) : λ~0,7, protection des paires cause/résultat.
5. **Validité temporelle allégée** (§10, Zep) : `valid_from/valid_to/invalidated_by`, invalidation sans suppression, malus au retrieval.
6. **Renforcement/oubli calibré** (§9, MemoryBank) : demi-vie ∝ importance, renforcement à la réinjection, temps narratif.
7. **Consolidation différée type « sleep-time »** (§8) : déplacer en arrière-plan liens, fiches, dédup, résumés de clusters/communautés (§1/§4) — tous les appels LLM non urgents y convergent.
8. **Recettes LongMemEval** (§12) : expansion de clés par alias à l'indexation, expansion temporelle de requête, seuil d'abstention (« aucun souvenir »).
9. **Consolidation ADD/UPDATE/DELETE de Mem0** (§5), limitée aux contradictions d'attributs mêmes entités, journalisée, en différé.

### Intéressant — prototyper après le benchmark, derrière un flag

10. **Double niveau LightRAG** (§2) appliqué à Agent Mode + vecteurs de fiches d'entités.
11. **HyDE léger** (§13) : phrase d'événement hypothétique en bras RRF supplémentaire, optionnel.
12. **Juge LLM de rerank** (§15a) sur ~15 candidats ; cross-encoder local (§15b) seulement en expérimental (latence on-device documentée élevée).
13. **Politique épisodique/sémantique/pro prospective** (§19) : pondérations différenciées par type de mémoire.
14. **Évolution de fiches A-MEM** (§6) bornée : réécriture Entity-Lore en consolidation, événement source toujours vérité terrain.

### Décoratif / à éviter en l'état

15. **GraphRAG complet avec communautés de Leiden et réponses partielles par communauté** (§1) : coût LLM/indexation disproportionné pour le RP en continu ; ne garder que l'idée « résumé de communauté par arc » dans la consolidation.
16. **SPLADE local** (§14) : modèle à inférer par événement/requête en WebView — gain BEIR réel mais infrastructure inadaptée ; préférer l'expansion lexicale par LLM à l'extraction. Le choix RRF vs somme pondérée se tranche sur le benchmark maison, pas dans la littérature.
17. **DPP** (§16) : remplacé par MMR à cette échelle.
18. **MemoryOS comme cadre** (§7) : utile comme vocabulaire (politique de promotion vers Core Facts), pas comme réécriture architecturale — VectTauri a déjà ses trois niveaux.
19. **Scores marketing 2026 des fournisseurs mémoire** (Mem0 « 92 % LoCoMo », pages commerciales) : protocoles/juges incompatibles avec les papiers 2024-2025 ; ne pas décider sur cette base.

## Gaps et limites de cette revue

- Aucune source primaire n'évalue ces méthodes **en RP multi-tours avec LLM génératif RP** : tous les gains cités viennent de QA/conversation analytics. Les « gains attendus » ci-dessus sont des transferts argumentés, pas des mesures VectTauri — d'où la priorité absolue du benchmark maison (§11).
- Les papiers Zep et les pages Mem0 2026 sont des documents de fournisseurs : chiffres du résumé uniquement, baselines choisies par l'auteur.
- Le coût réel d'un cross-encoder ou d'un modèle SPLADE en WebView Tauri n'est pas mesuré ici (littérature on-device générique seulement) ; à prototyper avant tout engagement.
- Pas de source fiable trouvée sur un « oubli » appris spécifiquement pour la fiction interactive (personnages/films) : MemoryBank reste le transfert le plus proche.
