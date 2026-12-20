# Apprendre l'IA et les LLM en diagnostiquant VectTauri

**Parcours de 8 modules — version du 20 décembre 2026**

Ce guide fait partie du dossier de revue : [état des lieux](etat-des-lieux-2026-12-20.md) · [bibliographie](bibliographie-llm-rp.md) · [runs Recall Lab](recall-lab-runs-2026-12-20.md) · [roadmap](../HISTORIQUE-ET-ROADMAP.md).

Ce parcours s'adresse au propriétaire de VectTauri, développeur web/JS sans formation formelle en machine learning, qui veut comprendre les concepts **et** savoir les diagnostiquer dans son outil. Aucun entraînement de modèle, aucune modification du code, aucun chat privé : les exercices s'appuient sur des données de test, la fixture [`recall-lab-rp.json`](../../tests/fixtures/recall-lab-rp.json), des chats fictifs et la lecture du code. Durée réaliste : **8 à 9 h** (10–15 min d'explication et 20–30 min d'exercice par module ; le fil rouge occupe les trois dernières séances).

Trois règles : **(1) aucun entraînement, aucun fine-tuning** ; **(2) données fictives uniquement** ; **(3) une variable à la fois** — notez date, modèle, backend et réglages. Coûts : **0 €** (lecture, tests, fixture, `Query Tester` sans génération — les embeddings de requête peuvent être facturés) ; **1–3 €** (extraction d'un chat fictif de 12–16 messages avec un petit modèle) ; **optionnel** (Qdrant, StoryArc/LoreBase/Entity-Lore). Fixez un plafond (`ChatHistory → Model routing and spending`), évitez **Production tests**, exportez avant toute expérience, et datez chaque chiffre.

## 1. Parcours en 8 modules

### Module 1 — Ce qu'est un LLM : jetons, contexte, génération (≈ 45 min)

**Objectifs.** Expliquer ce qu'un LLM reçoit et renvoie ; distinguer jeton, mot et contexte.

**L'essentiel (10–15 min).** Un LLM reçoit des **jetons** (le prompt) et prédit le jeton suivant ; la génération est une boucle d'échantillonnage. Il n'a **aucune mémoire entre appels** : la « mémoire » est un texte réinjecté. La fenêtre de contexte est la taille maximale du prompt ; la température règle le hasard (0,2 en extraction), pas la véracité. VectTauri estime **3 octets UTF-8 par jeton** (`context-report.js`). Analogie : un improvisateur brillant et amnésique ; on lui tend un scénario à chaque réplique, il ne lit que cela et écrit un mot à la fois.

**Ancrage.** `prompts-i18n.js` (prompt d'extraction) ; `Model usage` et `Diagnostics → Context`.

**Exercice (≈ 20 min, 0 €).** 1) Dans `prompts-i18n.js`, repérez `OUTPUT SCHEMA` et listez trois choses que le modèle ne voit pas. 2) Prenez 300 mots fictifs, divisez leurs octets UTF-8 par 3 ; comparez au compteur de l'hôte. 3) Sur un chat fictif, envoyez un message et distinguez dans `Diagnostics → Context` le prompt système des blocs mémoire.

**Contrôle.** *Pourquoi le modèle ne se souvient-il pas du message précédent ?* Chaque appel est sans état ; l'historique est renvoyé dans le prompt, la mémoire ancienne est récupérée puis injectée. *Que change la température ?* Le hasard de l'échantillonnage ; 0,2 stabilise l'extraction.

**Erreurs.** Croire que le modèle a lu tout le chat ; croire qu'un jeton est un mot.

**Lecture.** Vaswani 2017 ; Brown 2020.

### Module 2 — Embeddings et similarité (≈ 45 min)

**Objectifs.** Expliquer embedding et cosinus ; lire `buildEmbedText` ; diagnostiquer un changement de modèle.

**L'essentiel (10–15 min).** Un **embedding** place un texte sur une carte de sens ; deux textes proches ont des vecteurs proches. Le **cosinus** mesure l'angle, pas la vérité : « Ana est vivante » et « Ana est morte » peuvent être proches. Changer de modèle, c'est changer de carte : depuis le 12/12/2026, VectTauri ignore les vecteurs d'un autre modèle, même à dimension égale ; il faut revectoriser. Analogie : une carte de bibliothèque ; la proximité ne dit pas lequel des textes est vrai.

**Ancrage.** `buildEmbedText`/`parseEmbedText` dans `eventbase-schema.js` ; `query-embedding.js` ; `Similarity threshold` ; `Embedding calls & cache`.

**Exercice (≈ 25 min, 0–0,05 €).** 1) Listez les champs que `buildEmbedText` envoie au modèle. 2) Sur le chat fictif, lancez `Query Tester` avec un nom propre, sa paraphrase, puis une question hors sujet ; notez les trois premiers événements. 3) Ouvrez `Embedding calls & cache` : hits, requêtes, tokens rapportés.

**Contrôle.** *Pourquoi deux textes opposés peuvent-ils avoir un cosinus élevé ?* L'embedding capture le sujet, pas la vérité ; une négation est un signal faible. *Que se passe-t-il si on change de modèle ?* Les anciens vecteurs sont ignorés ; la collection reste illisible jusqu'à revectorisation.

**Erreurs.** Confondre embedding et génération ; croire que similarité = fait vrai.

**Lecture.** Karpukhin 2020 ; Thakur 2021.

### Module 3 — Recherche hybride, BM25, RRF, re-rank (≈ 50 min)

**Objectifs.** Expliquer BM25, RRF et re-rank ; distinguer A1/A2/A3 ; calculer un score pondéré.

**L'essentiel (10–15 min).** Le dense trouve le sens, BM25 les mots exacts. **BM25** récompense les mots rares (IDF), sature les répétitions (`k1` 1,5) et normalise la longueur (`b` 0,75). **RRF** fusionne des classements par `1/(k + rang)` : il compare des rangs, pas des scores. A1 (Standard) mélange 0,5/0,5 ; A2 (Standard + Hybrid) 0,55/0,45 avec bonus/penalty ; A3 (Qdrant) fait le RRF natif sur toute la collection. Sur Standard, EventBase utilise **A1 quel que soit le Method de la page Core** ; A1/A2 ne voient que ~40–100 candidats, A3 voit tout. Le re-rank VectTauri est une **formule** (cosinus, importance, persistance, récence, ancre, duo), pas un cross-encoder ; le natif Qdrant est opt-in, non équivalent (Spearman 0,719). Analogie : deux bibliothécaires, l'un par sujet, l'autre par mots exacts ; RRF fusionne leurs classements.

**Ancrage.** `search.md`, `hybrid-backend-comparison.md`, `bm25-scorer.js`, `eventbase-retrieval.js` (`_jsFinalScore`, `isDuplicateEvent`, `pickVariedEvents`) ; défauts : 0,55/0,20/0,15/0,10 ; ancre 0,20 ; dédup 10 ; variété 0,15.

**Exercice (≈ 30 min, 0 €).** 1) Comparez A (cosinus 0,95, importance 3, persistance 0, récence 1,0) et B (cosinus 0,50, importance 9, persistance 1, récence 0,40) avec les poids par défaut, puis 0,20/0,50/0,15/0,15 : le classement s'inverse ; les poids encodent une politique. 2) Sur le chat fictif, testez un nom rare puis sa paraphrase ; lisez `Last retrieval`. 3) Exécutez `npx vitest run tests/bm25-scorer.test.js`.

**Contrôle.** *Pourquoi BM25 ne rattrape-t-il pas un événement hors top-100 ?* Sur Standard, il ne réordonne que les candidats du dense ; seul A3 cherche partout. *Que fait RRF ?* Il additionne des rangs réciproques ; `k` pèse les premiers rangs.

**Erreurs.** Croire que RRF additionne des scores ou que le re-rank fait remonter un événement hors top-100 ; croire que le Method de la page Core pilote EventBase sur Standard.

**Lecture.** Robertson & Zaragoza 2009 ; Cormack 2009.

### Module 4 — Extraction structurée et sorties JSON (≈ 45 min)

**Objectifs.** Lire le prompt et le schéma ; distinguer JSON valide et extraction correcte.

**L'essentiel (10–15 min).** L'extraction transforme une fenêtre en événements JSON. Le prompt fixe les règles, les 18 `event_type`, l'importance 1–10, les champs et des exemples. Le modèle ne voit pas les événements stockés, sauf avec **Show stored events to the extractor** ; il peut dupliquer ou contredire. `parseJsonArrayFromLlm` tolère fences et tableaux noyés, mais un JSON coupé par `max_tokens` perd la fin ; `validateEvent` coerce un type inconnu en `other`, borne l'importance, exige un `summary` non vide et signale les erreurs. Un JSON valide n'est pas une extraction vraie. Le schéma 1.7 ajoute `updates` ; `state_basis` distingue `observed`, `belief`, `report`. Analogie : un formulaire d'enquête ; le validateur refuse les cases vides, pas les erreurs de contenu.

**Ancrage.** `prompts-i18n.js` (`OUTPUT SCHEMA`), `eventbase-schema.js` (`EVENT_TYPES`, `EVENTBASE_SCHEMA_VERSION = 1.7`, `validateEvent`), `llm-provider-call.js`, `eventbase-extractor.js` ; `Min importance to store` 3, `Max events per window` 3, `Temperature` 0,2.

**Exercice (≈ 25 min, 0 €).** 1) Reliez cinq champs de la fixture aux règles du prompt. 2) Rédigez deux événements JSON pour une scène fictive de six messages ; vérifiez `EVENT_TYPES` et la grille d'importance. 3) Exécutez `npx vitest run tests/eventbase-schema.test.js tests/eventbase-extraction-prompts.test.js`, puis comparez au `Database Browser`.

**Contrôle.** *Pourquoi un JSON valide peut-il être faux ?* La forme est bonne, le contenu peut être halluciné ou incomplet. *Que se passe-t-il si la sortie est coupée ?* Les derniers événements sont perdus ; la fenêtre peut être signalée tronquée.

**Erreurs.** Croire que JSON valide = extraction correcte ; croire que plus de champs = meilleure mémoire.

**Lecture.** Chhikara 2025 ; Park 2023.

### Module 5 — RAG et orchestration du prompt/budgets (≈ 50 min)

**Objectifs.** Décrire la chaîne RAG ; lire un budget de contexte ; comprendre blocs et minima protégés.

**L'essentiel (10–15 min).** RAG = récupérer puis générer : requête → embedding → recherche → re-rank → formatage → budget → injection → génération. Le prompt est un **document budgeté** : EventBase, StoryArc, récap, épingles, Story State et lore se partagent la place. Par défaut, budget par scène : mémoire = `min(15 % du contexte, 40 % de la place libre)` ; adaptatif 8 % (max 3 500 tokens estimés) ; partagé 15 %. Les **minima protégés** (premier événement, tête + première ligne StoryArc, dernier récap, premier pick lore) restent entiers et peuvent dépasser la cible : c'est compté, pas un plafond dur. « Lost in the Middle » : le milieu d'un long contexte est moins bien utilisé ; mieux vaut peu de bons événements. Analogie : un plateau-repas ; les plats protégés restent même si le plateau déborde.

**Ancrage.** `scene-budget-core.js` (0,15 ; 0,40 ; 0,08 ; 3 500), `context-report.js` (`contextReport().memoryBudget`), `summarizer-injection.js`, `retrieval-trace.js` ; outils `Memory budget (bytes)`, `Last retrieval`.

**Exercice (≈ 30 min, 0–0,05 €).** 1) Après une réponse sur le chat fictif, relevez dans `Diagnostics → Context` les blocs, tailles et source du budget. 2) Calculez un budget 64k à la main et comparez aux profils 64k (EventBase 3 500, LoreBase 6 000, récap 2 000, Core Facts 800, Story State 800). 3) Ouvrez `Memory budget (bytes)` et `Last retrieval` : cherchez un dépassement protégé et un événement écarté.

**Contrôle.** *Pourquoi le contexte long ne remplace-t-il pas la récupération ?* Le milieu est moins bien utilisé et le coût augmente. *Pourquoi les octets EventBase dépassent-ils le cap ?* Ils incluent cadrage, RAG et balise XML.

**Erreurs.** Croire que tout mettre dans le contexte remplace la recherche ; croire que les octets sont des jetons.

**Lecture.** Lewis 2020 ; Liu 2023 ; Es 2023.

### Module 6 — Mémoire, agents, graphes narratifs (≈ 50 min)

**Objectifs.** Distinguer les quatre types de mémoire ; expliquer agents, graphe, LoreBase et Entity-Lore.

**L'essentiel (10–15 min).** VectTauri ne fait qu'une partie de la mémoire. Les quatre types de `types-of-memory.md` : histoire (EventBase), lieux/concepts (lorebook), fiche statique (lorebook/Entity-Lore), état dynamique (tracker, pas VectTauri). EventBase stocke des événements ; Summarizer garde les derniers ; StoryArc suit des fils (`continues`, `caused_by`, `reveals`) ; Agent Mode ajoute un planificateur (jusqu'à 6 requêtes, +5 événements) ; LoreBase choisit des entrées par scène ; Entity-Lore écrit des fiches après 10 événements, rattrape toutes les 30. Un graphe n'est pas une vérité : liens produits par un modèle, alias à fusionner, nœuds qui routent sans remplacer les événements. Les audiences (`informed_characters`) et indices de présence sont des indices : le narrateur reçoit quand même les souvenirs privés ; pas de mode Strict/Tagged. Repères : StoryArc ≈ 0,70 $ pour 1 822 événements ; Agent Mode ≈ 0,0004 $/tour. Analogie : une bibliothèque avec index, bibliothécaire, carnet de fils et planificateur.

**Ancrage.** `types-of-memory.md`, `story-arc.md`, `search.md#agent-mode`, `lorebase.md`, `entity-lore.md` ; `agentic-retrieval.js`, `story-arc-retrieval.js`, `eventbase-memory-neighbors-core.js`, `lorebase-pick-core.js`.

**Exercice (≈ 30 min, 0 € ; option LinkGraph).** 1) Classez cinq fonctionnalités dans les quatre types ; justifiez (« Mira est en colère » ne va pas dans une fiche statique). 2) Dans la fixture, reconstituez trois fils, deux paires périmées et une paire interdite ; expliquez pourquoi un top-k naïf échoue sur `q25-compass-open`. 3) Lisez `selectNeighbors` et prédisez les `M1…M6` ; avec Qdrant, ouvrez `StoryArc → LinkGraph` sur un petit chat.

**Contrôle.** *Pourquoi VectTauri ne suit-il pas l'humeur d'un personnage ?* C'est de l'état dynamique, confié à un tracker. *Pourquoi un nœud ne remplace-t-il pas les événements ?* Il route et relie ; la consolidation agressive perd du rappel.

**Erreurs.** Croire que mémoire = un gros résumé ou que graphe = vérité ; croire que plus d'agent = mieux.

**Lecture.** Packer 2023 ; Maharana 2024 ; Edge 2024.

### Module 7 — Évaluation et mesure (Recall Lab, métriques, protocoles) (≈ 60 min)

**Objectifs.** Lire et calculer les métriques ; construire un banc ; lancer un A/B ; connaître les limites de Recall Lab.

**L'essentiel (10–15 min).** Mesurer, c'est comparer une décision à un **banc étiqueté**. Recall Lab : questions avec IDs attendus/interdits/périmés ; `k` dans le dataset (défaut 10, max 50) ; vraie recherche EventBase en dry-run (Agent Mode et Story Arc forcés off, aucune écriture, aucune extraction, embeddings de requête possiblement facturés). Métriques : **Recall@K** (moyenne macro), **recallAll** (tout le bloc injecté), **MRR** (`1/rang` du premier attendu), **nDCG@K** (binaire, décote log), **contamination** (interdits injectés), **fausse supersession** (périmés injectés), octets, échecs. A/B = B − A ; critères ordonnés (rappel, MRR, nDCG, contamination, supersession, octets). Limites : EventBase seul, budget partagé non finalisé, pas de StoryArc/Agent, pas de prompt complet ; **des runs réels de retrieval existent (v3/v4/v5, 89 événements)**, mais ils ne couvrent ni l'extraction ni la génération ; la comparaison de deux extractions n'est pas mesurée sur un vrai chat au 20/12/2026. Analogie : un contrôle qualité ; un score sur 8 questions est un signal, pas une preuve.

**Ancrage.** `recall-lab.md` ; `recall-lab-core.js` (`evaluateQuestion`, `aggregateMetrics`, `evaluateRun`, `compareRuns`), `recall-lab-runner.js`, `recall-lab-eventbase.js` ; fixture (34 événements, 42 questions) ; `retrieval-trace.js`. Le rapport contient désormais `datasetHash`, `environment` (version, backend, embedding) et, par profil, `settings` et `settingsHash` : deux runs avec le même hash de réglages et le même hash de dataset sont comparables. Repères datés (runs 19–20/12, 89 événements, qwen3-embedding-8b) : v3 0,947 → 1,000 avec `native + gap 2` (contamination 12 → 10) ; v4 0,854 → 0,938 avec `importance/recency 0,05` (contamination 13 → 12) ; v5 0,958 → 1,000 avec `dedup 0,92` (contamination 4 → 4). Aucun réglage ne gagne sur les trois jeux ; la baseline A n'est pas constante d'un run à l'autre. Détail : [recall-lab-runs-2026-12-20.md](recall-lab-runs-2026-12-20.md).

**Exercice (≈ 30 min, 0 €).** 1) Exécutez depuis la racine : `node --input-type=module -e "import {evaluateQuestion} from './src/features/recall-lab/recall-lab-core.js'; const q={id:'q1',query:'x',expectedEventIds:['A','B'],forbiddenEventIds:['F']}; console.log(evaluateQuestion(q,['A','F','B'],{k:2}));"` ; lisez `recallAtK: 0.5`, `recallAll: 1`, `mrr: 1`, `ndcgAtK ≈ 0.613`, `contaminationCount: 1`. 2) Exécutez `npx vitest run tests/recall-lab-core.test.js tests/recall-lab-fixture.test.js` (32 tests). 3) Rédigez un dataset de 8 questions (5 `fact`, 1 `temporal`, 1 `thread` avec `staleEventIds`, 1 `hard-negative` avec `forbiddenEventIds`), IDs du `Database Browser`, `k: 10`.

**Contrôle.** *Recall@K et recallAll peuvent-ils différer ?* Oui : un attendu au rang 8 avec K=5 compte dans recallAll seulement. *Que mesure un A/B ?* La différence B − A sur ces questions, pas une preuve universelle.

**Erreurs.** Conclure d'un seul chiffre ou d'un seul run ; optimiser sur les questions qui ont servi à choisir les réglages.

**Lecture.** Lewis 2020 ; Liu 2023 ; Maharana 2024 ; Wu 2024.

### Module 8 — Coûts, sécurité, limites et choix d'architecture (≈ 45 min)

**Objectifs.** Estimer un coût par fonctionnalité ; lire le modèle de menace ; choisir Standard vs Qdrant.

**L'essentiel (10–15 min).** Le coût dominant n'est pas la réponse RP, c'est l'**extraction** : le prompt est renvoyé à chaque fenêtre de 2 messages ; les notes de recherche citées dans la roadmap parlent d'environ 3 500 jetons d'entrée par fenêtre et ≈ 175 k jetons pour 100 messages avant le contenu. Autres postes : embeddings, StoryArc, Agent Mode, LoreBase, Entity-Lore, retries, tests de production. `Model usage` couvre la génération avec tokens/coût fournis (parfois partiels) ; `Embedding calls & cache` couvre les embeddings **sans tarif ni USD** ; compteurs de session. Les plafonds `Model routing and spending` sont des garde-fous locaux. Sécurité : mono-utilisateur ; clés dans le WebView ; Qdrant sans auth, ne l'exposez pas ; l'injection de prompt via chats/lorebooks/collections n'est pas auditée ; pas de chats privés en exercice. Architecture : Standard (A1/A2, petit chat) vs Qdrant (A3, requis pour StoryArc, LoreBase, Entity-Lore, Agent Mode) ; pas d'entraînement, pas de cache sémantique, pas de multi-utilisateur. Analogie : un budget de voyage ; le billet (extraction) est payé à chaque étape, les extras coûtent, on vérifie les reçus.

**Ancrage.** `model-spending.js`, `model-call-queue.js`, `embedding-usage.js`, `embedding-cache.js`, `retrieval-budget.js` ; `README.md` ; `HISTORIQUE-ET-ROADMAP.md` §2.2, §2.5, §3.6.

**Exercice (≈ 30 min, 0–0,05 €).** 1) Remettez `Model usage` à zéro, jouez cinq réponses, calculez le coût par 100 messages et par fenêtre ; comparez à `fenêtres × jetons d'entrée`. 2) Listez trois choses à ne jamais faire (exposer Qdrant, lancer `Production tests` sans besoin, mettre un chat privé dans un dataset). 3) Remplissez un tableau de décision Standard vs Qdrant.

**Contrôle.** *Pourquoi les embeddings n'apparaissent-ils pas dans le coût USD de `Model usage` ?* Ils sont hors ledger ; la carte donne requêtes et tokens sans tarif. *Pourquoi un plafond local ne garantit-il pas la facture ?* Le fournisseur peut facturer au-delà ou ne pas fournir de prix.

**Erreurs.** Croire que le coût, c'est la réponse RP ; croire que l'extension est une frontière de sécurité ou que plus de features = mieux.

**Lecture.** Chhikara 2025 ; Wu 2024 ; `HISTORIQUE-ET-ROADMAP.md` §3.6.

## 2. Planning sur 4 semaines et projet fil rouge

**Rythme.** 3 séances/semaine, 45–60 min, ≈ 9 h ; 10–15 min de lecture, 20–30 min d'exercice, 5 min de notes. Si vous n'avez qu'une heure par semaine, étalez sur 8 semaines sans sauter les séances 7–9.

| Semaine | Séance | Module / activité | Livrable |
|---|---|---|---|
| 1 | S1 | M1 ; créer un chat fictif de 12–16 messages | Chat + « ce que le modèle voit » |
| 1 | S2 | M2 ; vectoriser (petit modèle, 6–8 fenêtres) ; `Database Browser` | Collection de 8–12 événements + coût |
| 1 | S3 | M3 ; `Query Tester` ×3 + `Last retrieval` ; test BM25 | 3 observations |
| 2 | S4 | M4 ; prompt + schéma ; 2 événements à la main | 2 événements + écarts |
| 2 | S5 | M5 ; `Diagnostics → Context` ; calcul de budget | Tableau blocs / octets / cibles |
| 2 | S6 | M6 ; 4 types de mémoire ; fils de la fixture | Carte de 3 fils + 3 défaillances |
| 3 | S7 | M7 ; métriques à la main + tests ; dataset | Dataset JSON de 8 questions |
| 3 | S8 | Baseline A ; export ; corriger les libellés | Rapport A + notes |
| 3 | S9 | Profil B `{"eventbase_retrieval_top_k": 6}` ; export | Rapport A/B + 5 lignes |
| 4 | S10 | M8 ; coût par 100 messages ; sécurité ; architecture | Coût + 3 risques |
| 4 | S11 | Analyse A/B ; note de décision | Note de décision (1 page) |
| 4 | S12 | Revue des pièges ; finalisation ; prochaine question | Rapport final |

**Projet fil rouge : « Réduire Events per reply de 10 à 6, combien d'octets pour combien de rappel ? »** Décision réelle, peu coûteuse, sans ré-extraction : le profil A utilise vos réglages, le profil B ajoute un seul override.

1. **Pré-enregistrer.** Décision (`eventbase_retrieval_top_k` 10 → 6), hypothèse (« les octets baissent d'au moins 20 % sans perte de `recallAll` > 0,05 »), critère d'adoption (par exemple : `recallAll` baisse ≤ 0,05, aucune question dont l'événement a une importance ≥ 8 ne devient manquée, contamination non hausse, octets en baisse ≥ 20 %) et limite (8–12 questions, un chat, un modèle : résultat directionnel, pas significatif).
2. **Construire le banc.** Chat fictif ; 8–12 questions ; 60 % `fact`, 20 % `temporal`/`thread`, 20 % `hard-negative` ; `k: 10` (ne mettez pas `k: 6`, sinon les deux profils sont tronqués et la différence est masquée). Squelette minimal : `{"version":1,"k":10,"questions":[{"id":"q01","type":"fact","query":"...","expectedEventIds":["<id>"],"staleEventIds":["<id>"]}]}` ; voir `recall-lab.md` pour `forbiddenEventIds` et les groupes. Remplacez les chevrons par les `event_id` du `Database Browser → View chunks` ; Recall Lab refuse un label absent de la collection.
3. **Baseline A.** Lancez `Recall Lab`, exportez le rapport ; relevez `recallAtK`, `recallAll`, `mrr`, `ndcgAtK`, `contamination`, `falseSupersession`, `avgInjectedBytes`, `failedQuestions`. Lisez les manqués : stocké non trouvé, ou non stocké ?
4. **Profil B.** Collez `{"eventbase_retrieval_top_k": 6}` dans **Profile B overrides**, relancez, exportez. Comparez B − A, `better`/`worse`/`same`, octets et `recallAll` avant `recallAtK` (avec K=10, B n'a que 6 événements).
5. **Décider.** Appliquez le critère pré-enregistré, pas l'inverse. Si le résultat est ambigu, gardez 10 et notez ce qui manque (plus de questions, un autre chat, un autre modèle).
6. **Restituer.** Une page : décision, hypothèse, dataset, protocole, tableau A/B, limites (petit n, EventBase seul, budget partagé non finalisé, embeddings de requête facturés), prochaine question.

**Variante avancée (optionnelle).** Comparer deux extractions du même chat avec `Show stored events to the extractor` off/on : dupliquez le chat, extrayez chaque copie dans sa collection, écrivez le dataset sur A, choisissez B dans **Profile B collection**. Recall Lab reconnaît les faits par messages, type et résumé (Dice ≥ 0,5), et dit si un manqué est « non stocké » ou « stocké non trouvé ». Coût : 2 × extraction ; la fonctionnalité est livrée mais **non mesurée sur un vrai chat** au 20/12/2026. À réserver à la semaine 4, après le fil rouge principal.

## 3. Glossaire de 25 termes

1. **Jeton (token)** — Unité de texte du tokenizer. Ex. : 3 octets/jeton dans les budgets.
2. **Fenêtre de contexte (context window)** — Nombre maximal de jetons lus. Ex. : `Diagnostics → Context`.
3. **Génération autorégressive (autoregressive generation)** — Texte produit jeton par jeton. Ex. : le tableau JSON d'une fenêtre EventBase.
4. **Plongement vectoriel (embedding)** — Vecteur qui représente le sens d'un texte. Ex. : événements et requêtes vectorisés.
5. **Vecteur dense (dense vector)** — Toutes dimensions remplies. Ex. : cosinus entre vecteurs d'événements.
6. **Similarité cosinus (cosine similarity)** — Angle entre deux vecteurs. Ex. : `Similarity threshold`, poids Cosine.
7. **Vecteur creux (sparse vector)** — Poids pour les seuls mots présents. Ex. : sparse Qdrant pour A3.
8. **Score BM25 (BM25)** — Score lexical des mots rares, répétitions saturées. Ex. : `bm25-scorer.js`, `k1` 1,5, `b` 0,75.
9. **Recherche hybride (hybrid search)** — Sens + mots exacts. Ex. : A1/A2, A3.
10. **Fusion par rangs réciproques (Reciprocal Rank Fusion, RRF)** — Fusion par `1/(k + rang)`. Ex. : A2 `k=60`, Qdrant `k=2`.
11. **Re-classement (re-ranking)** — Réordonnancement par un second signal. Ex. : cosinus, importance, persistance, récence, ancre, duo.
12. **Extraction structurée (structured extraction)** — Texte libre → enregistrements conformes à un schéma. Ex. : événements JSON d'EventBase.
13. **Schéma d'événement (event schema)** — Contrat des champs. Ex. : schéma 1.7, `state_basis`, `updates`.
14. **RAG (Retrieval-Augmented Generation)** — Récupérer, mettre dans le prompt, générer. Ex. : bloc `<VectFoxMemory>`.
15. **Budget de contexte (context budget)** — Partage de la place entre blocs. Ex. : `Memory budget (bytes)`.
16. **Événement (event)** — Fait structuré de l'histoire. Ex. : `eb_debt_ten_crowns`.
17. **Graphe narratif (narrative graph)** — Événements reliés. Ex. : `continues`, `caused_by`, `reveals`.
18. **Agent planificateur (planner agent)** — Modèle qui décompose en recherches. Ex. : Agent Mode, 6 requêtes.
19. **Rappel@K (Recall@K)** — Attendus dans les K premiers. Ex. : `recallAtK`.
20. **MRR (Mean Reciprocal Rank)** — Moyenne de `1/rang` du premier attendu. Ex. : 1 si en tête.
21. **nDCG@K (Normalized Discounted Cumulative Gain)** — Classement binaire décoté. Ex. : `ndcgAtK`.
22. **Contamination (contamination)** — Interdits injectés. Ex. : `eb_cy_arrives` interdit.
23. **Fausse supersession (false supersession)** — Fait périmé injecté. Ex. : promesse avant retour.
24. **Extraction consciente de la mémoire (memory-aware extraction)** — Montrer les événements stockés à l'extracteur. Ex. : `M1…M6`, `known`/`updates`.
25. **Ghosting (ghosting)** — Retirer les vieux messages bruts. Ex. : `Ghost vectorized messages`.

## 4. Guide de diagnostic : 6 symptômes

**1. Mauvais rappel.** *Hypothèses :* non stocké (extraction, importance, fenêtre non lue) ; stocké non récupéré (top-K, seuil, embedding, tokenizer, dédup, variété, budget, modèle, pause) ; récupéré non injecté (budget, formatage, StoryArc/Agent). *Expérience :* `Database Browser` (existe-t-il ?), `Check coverage`, `Query Tester` + `Last retrieval`, Recall Lab (`missedExpectedIds`). *À examiner :* `Min importance`, `Events per reply`, `Similarity threshold`, poids, `eventbase_dedup_*`, `eventbase_event_variety`, `Show stored events`, verrou/pause, modèle/tokenizer.

**2. Latence.** *Hypothèses :* extraction auto-sync et attente du Ghosting ; routeur/cut StoryArc ; planificateur Agent Mode ; embedding lent ; backend ou grosse collection ; rate-limit, retries, hedge ; modèle local. *Expérience :* `Model usage` (durée par fonctionnalité), `Embedding calls & cache`, `Last retrieval`, console `Lifecycle`/`Verbose` ; comparez StoryArc/Agent off, puis chat court vs long. *À examiner :* `Retrieval timeout`, `Planner timeout`, `Search timeout`, `Extraction timeout`, `StoryArc mode`, `Agent Mode`, `Ghosting`, `Auto-sync`, `Windows at once`, `Events at once`, `Hedge slow calls`, `Insert batch size`, Standard vs Qdrant, `Max output tokens`. Un timeout n'est pas un remède : il peut doubler la facture.

**3. Coût.** *Hypothèses :* prompt d'extraction renvoyé à chaque fenêtre ; fenêtres trop nombreuses ; revectorisation ; retries ; swipes ; liens StoryArc et `Regenerate links` ; Agent Mode ; picks LoreBase ; réécritures Entity-Lore ; embeddings ; tests de production. *Expérience :* remettez `Model usage` et `Embedding calls & cache` à zéro, jouez cinq réponses, relevez le coût par fonctionnalité, extrapolez par 100 messages ; comparez à `fenêtres × jetons d'entrée` ; vérifiez la fraction des coûts rapportés (`2/5` = trois appels sans prix). *À examiner :* `Window size`/`overlap`, `Windows at once`, `Max output tokens`, `Show stored events`, `StoryArc`, `Agent Mode`, `LoreBase accuracy`, `Entity-Lore` (`Write at`, `Catch up every`), `Events per reply`, budgets, `Ghosting` (lots), `Reuse memory on swipe`, `Model routing`, `Production tests` (à éviter). Les embeddings sont hors ledger USD : requêtes et tokens rapportés, pas de tarif.

**4. Hallucination.** *Hypothèses :* fait absent (non extrait, chat non vectorisé) ; présent mais non injecté (top-K, budget, seuil) ; injecté mais ignoré (trop de blocs, position, « Lost in the Middle », cadrage faible) ; conflit de sources ; lorebook manquant ; contexte saturé ; injection de prompt ; le modèle « sait » plus que le personnage. *Expérience :* `Query Tester` + `Last retrieval` : qu'est-ce qui a été injecté ? Si le fait n'y est pas, le problème est la récupération. `Diagnostics → Context` : blocs, tailles, `EventBase and World Info`, `Same fact`, `Possible changes to canon` ; `Review story` pour les connaissances. Ajoutez un `Core Facts` ou une entrée lorebook pour un fait stable. *À examiner :* `Core Facts`, `Events per reply`, `RAG context`/`XML tag`, `Injection format`, `Mark outdated events`, `Thread status`, `Presence hints`, `Character state hints`, `Summarizer Injection`, budgets, `LoreBase`, `Story State`, position d'injection, `Text Cleaning`, température du modèle de chat. Aucune récupération ne garantit la vérité.

**5. Conflit de lore.** *Hypothèses :* lorebook et EventBase contradictoires (canon vs évolution) ; événement périmé non marqué ; fil non résolu ; date/ordre faux ; alias ; doublons ; `state_basis` mal étiqueté ; savoir privé/public ; fiche Entity-Lore ou Story State périmée ; épingle Core Facts contradictoire ; mauvais pick LoreBase. *Expérience :* `Diagnostics → Context` (`EventBase and World Info`, `Same fact`, `Possible changes to canon`, `Shorten exact lore copies`), `Review story`, `LoreBase tester`, `Database Browser → Search`, `Query Tester`, Recall Lab avec `staleEventIds` ; vérifiez `state_basis`, `informed_characters`, `resolved_threads` ; ajoutez `THREADS:`/`RESOLVED:` sur les libellés. *À examiner :* `LoreBase` (picks, accuracy, budget), `Mark outdated events`, `Thread status`, `Character state hints`, `Presence hints`, `Core Facts`, `Story State`, `Entity-Lore`, `Show stored events` (`updates`), `Injection format`, position World Info. Les analyses `Same fact`/`Possible changes` sont heuristiques ; `Compare by meaning` peut rapprocher deux affirmations opposées et ne supprime rien.

**6. Dérive de personnage.** *Hypothèses :* fiche absente ou non choisie ; Entity-Lore non écrite ou périmée ; alias non fusionné ; état dynamique attendu à tort de la mémoire ; événements récents non injectés ; relation ou évolution non capturée ; fuite de savoir privé ; voix portée par le modèle ; contexte trop long ; `Character evolution`/`Character state hints` off ; Story State périmé. *Expérience :* `Review story` (`Character evolution`, `Who knows this memory?`), `LoreBase tester` (la fiche a-t-elle été choisie ?), `Database Browser` (événements nommant le personnage), `Query Tester`, `Diagnostics → Context`, `Summarizer Injection` on/off, fusions `Entity`. *À examiner :* `Entity-Lore` (on/off, `Write at`, `Catch up every`, `Lock`, édits), `Entity`, `Character evolution`, `Character state hints`, `Presence hints`, `Summarizer Injection`, `LoreBase`, `Story State`, `Core Facts`, poids du re-rank, `StoryArc`, `Events per reply`, budget. Rappel : l'état dynamique relève d'un tracker, pas d'EventBase.

## 5. Pièges pédagogiques à éviter

1. **Confondre embedding et génération.** L'embedding produit un vecteur, la génération du texte ; un bon cosinus ne prouve pas une bonne réponse.
2. **Croire que le contexte long remplace la récupération.** Le milieu est moins bien utilisé, le coût monte, les bons souvenirs se diluent.
3. **Prendre un benchmark QA pour une preuve RP.** LoCoMo, LongMemEval, BEIR mesurent d'autres tâches ; les chiffres ne se transfèrent pas au RP.
4. **Optimiser sans banc étiqueté.** Un poids au feeling, plusieurs réglages à la fois : aucune preuve. Écrivez les attendus avant.
5. **Confondre stocké, récupéré, injecté et utilisé.** Chaque étage a ses outils : `Database Browser`, `Last retrieval`, `Diagnostics → Context`, Recall Lab.
6. **Croire que similarité = vérité.** « Ana est vivante » et « Ana est morte » peuvent être proches ; un fait périmé peut être pertinent.
7. **Croire que plus de mémoire = mieux.** Trop de blocs diluent, dépassent les cibles et coûtent ; les minima protégés peuvent déborder.
8. **Croire que le modèle sait ce que le personnage sait.** Les audiences sont des indices ; le narrateur reçoit les souvenirs privés ; pas de mode Strict/Tagged.
9. **Prendre les chiffres datés ou la fixture pour des mesures produit.** La fixture est synthétique ; les chiffres ont un modèle, un chat, une date.
10. **Utiliser ses chats privés comme terrain d'essai.** Prompts, embeddings et exports peuvent être intimes ; restez sur des données fictives.

## 6. Références vérifiées

- Vaswani et al., *Attention Is All You Need* (2017), [arXiv:1706.03762](https://arxiv.org/abs/1706.03762).
- Brown et al., *Language Models are Few-Shot Learners* (2020), [arXiv:2005.14165](https://arxiv.org/abs/2005.14165).
- Karpukhin et al., *Dense Passage Retrieval for Open-Domain Question Answering* (2020), [arXiv:2004.04906](https://arxiv.org/abs/2004.04906).
- Thakur et al., *BEIR: A Heterogenous Benchmark for Zero-shot Evaluation of Information Retrieval Models* (2021), [arXiv:2104.08663](https://arxiv.org/abs/2104.08663).
- Robertson & Zaragoza, *The Probabilistic Relevance Framework: BM25 and Beyond* (2009), [doi:10.1561/1500000019](https://doi.org/10.1561/1500000019).
- Cormack, Clarke & Buettcher, *Reciprocal rank fusion outperforms condorcet and individual rank learning methods* (2009), [doi:10.1145/1571941.1572114](https://doi.org/10.1145/1571941.1572114).
- Lewis et al., *Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks* (2020), [arXiv:2005.11401](https://arxiv.org/abs/2005.11401).
- Liu et al., *Lost in the Middle: How Language Models Use Long Contexts* (2023), [arXiv:2307.03172](https://arxiv.org/abs/2307.03172).
- Es et al., *Ragas: Automated Evaluation of Retrieval Augmented Generation* (2023), [arXiv:2309.15217](https://arxiv.org/abs/2309.15217).
- Packer et al., *MemGPT: Towards LLMs as Operating Systems* (2023), [arXiv:2310.08560](https://arxiv.org/abs/2310.08560).
- Park et al., *Generative Agents: Interactive Simulacra of Human Behavior* (2023), [arXiv:2304.03442](https://arxiv.org/abs/2304.03442).
- Maharana et al., *Evaluating Very Long-Term Conversational Memory of LLM Agents* (2024), [arXiv:2402.17753](https://arxiv.org/abs/2402.17753).
- Wu et al., *LongMemEval: Benchmarking Chat Assistants on Long-Term Interactive Memory* (2024), [arXiv:2410.10813](https://arxiv.org/abs/2410.10813).
- Edge et al., *From Local to Global: A Graph RAG Approach to Query-Focused Summarization* (2024), [arXiv:2404.16130](https://arxiv.org/abs/2404.16130).
- Chhikara et al., *Mem0: Building Production-Ready AI Agents with Scalable Long-Term Memory* (2025), [arXiv:2504.19413](https://arxiv.org/abs/2504.19413).
- Zheng et al., *Judging LLM-as-a-Judge with MT-Bench and Chatbot Arena* (2023), [arXiv:2306.05685](https://arxiv.org/abs/2306.05685).

**Conclusion.** Le bon réflexe n'est pas « quel réglage ajouter ? », mais « quel étage échoue, et comment le mesurer ? ». VectTauri est un système de récupération et d'orchestration, pas une mémoire magique : ses documents reconnaissent des limites (pas de plafond dur, pas de validation de bout en bout du prompt/génération, pas de mode épistémique strict, benchmarks datés). Les runs réels de retrieval existent ; savoir lire leurs limites, c'est déjà savoir diagnostiquer.
