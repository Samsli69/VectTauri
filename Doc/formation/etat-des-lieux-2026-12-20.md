# VectTauri — État des lieux fonctionnel, priorités et pistes de recherche

**Date de la revue :** 20 décembre 2026 · **HEAD :** `9fac6e73` · **Version du manifeste :** 2.0.0
**Documents liés :** [parcours de formation](parcours-ia-llm.md) · [bibliographie annotée](bibliographie-llm-rp.md) · [runs Recall Lab](recall-lab-runs-2026-12-20.md) · [protocole contrôlé](recall-lab-protocol-2026-12-20.md) · [A/B extraction](recall-lab-extraction-2026-12-20.md) · [micro-test génération](recall-lab-generation-2026-12-20.md) · [suivi Gemma](recall-lab-gemma-2026-12-20.md) · [test Muse/GLM](recall-lab-thinking-2026-12-20.md) · [DeepSeek 1214](recall-lab-deepseek-1214-2026-12-20.md) · [test known](recall-lab-known-2026-12-20.md) · [boucle RP headless](recall-lab-rp-headless-2026-12-20.md) · [boucle RP longue](recall-lab-rp-long-2026-12-20.md) · [runbook RP A/B](runbook-rp-ab-2026-12-20.md) · [updates au rappel](updates-au-rappel-2026-12-20.md) · [README](../../README.md) · [historique et roadmap](../HISTORIQUE-ET-ROADMAP.md)

> **But de ce document.** Répondre à trois questions : que sait faire VectTauri aujourd'hui, que faut-il améliorer ou ajouter pour le jeu de rôle, et que dit la recherche. Il sert aussi de point d'entrée pédagogique : chaque section renvoie aux concepts et aux expériences du [parcours de formation](parcours-ia-llm.md).

> **Addendum du 20/12/2026 (soir).** Depuis cette revue, **`updates` est lu au rappel** : un événement périmé est marqué `superseded_by`, son remplaçant est tiré dans le bloc simple (EventBase et Agent Mode) ou son résumé est mis dans la marque (StoryArc), et Recall Lab distingue un périmé résolu de la fausse supersession non résolue. Les lignes ci-dessous qui disent « pas lu au rappel » datent de la revue initiale ; la [roadmap](../HISTORIQUE-ET-ROADMAP.md) §7.2 et [EventBase](../features/eventbase.md#what-the-recall-does-with-a-link) font foi. Une **boucle RP `updates`** du soir (scénario neuf de 15 tours) a produit **9 liens et 8 cibles, 8/8 résolues** par le rappel : [rapport](recall-lab-updates-rp-2026-12-20.md), [résultats](recall-lab-updates-rp-results-2026-12-20.json). Tests : 5 980 passés, 6 ignorés (5 986), 375 fichiers passés + 1 ignoré (376) ; couverture 85,27 / 80,51 / 90,66 / 86,00 (avant le banc LoreBase), 48 planchers OK. Restent le run Recall Lab sur une collection qui contient des liens et l'évaluation RP TauriTavern.

---

## 0. En une page

**Verdict.** VectTauri n'est plus un « RAG de chat » : c'est une **couche de continuité narrative** complète, avec extraction d'événements structurés, recherche hybride, graphe narratif, sélection de lore, fiches de personnages, budgets de contexte et diagnostics. La mécanique est solide et remarquablement testée. Le problème n'est plus d'ajouter de la mémoire : c'est de **mesurer** celle qui existe, de **corriger** ce qu'elle se trompe, et de la rendre **lisible** pour le joueur et le MJ. **Des runs réels existent déjà** (14 rapports, 5 jeux, dont 13 sur la collection de 89 événements et 1 pilote sur 166) ; ils déplacent le problème de « pas de mesure » vers **la traçabilité et la validation croisée**.

**Cinq forces.**

1. **EventBase** : des événements structurés (schéma 1.7) plutôt qu'un résumé glissant ; 0 à 3 événements par fenêtre, avec cause, résultat, fils, audiences, `state_basis`, évolution et `updates`.
2. **Recherche hybride** : dense + BM25/sparse, RRF, re-rank par similarité, importance, persistance et récence ; Qdrant pour les grandes collections, Standard pour démarrer.
3. **StoryArc, LoreBase, Entity-Lore** : un graphe de liens narratifs, une sélection d'entrées de lorebook par scène, des fiches de personnages écrites automatiquement.
4. **Observabilité** : Last retrieval, Query Tester, Diagnostics → Context, Memory budget (bytes), Database Browser, Recall Lab, Model usage, Embedding calls & cache.
5. **Qualité d'ingénierie** : 5 980 tests, 86,00 % de couverture de lignes, 48 modules critiques protégés, CI avec hôte SillyTavern épinglé, replay Chromium, WebKit expérimental, documentation honnête sur ses limites.

**Cinq limites.**

1. **Preuve partielle** : 14 runs réels de Recall Lab existent (19–20/12 ; 13 sur la collection de 89 événements, 1 pilote sur 166), complétés par un protocole contrôlé de retrieval et un micro-A/B d'extraction ; la génération et le protocole complet à deux copies ne sont pas mesurés. La baseline A n'était pas constante d'un run à l'autre (le protocole l'explique) et les 14 rapports analysés ne contiennent pas le snapshot des réglages ; le format l'ajoute depuis le 20/12.
2. **Dédup** : sur 89 événements, la règle actuelle a déclaré 80 paires doublons ; le garde-fou par contenu (0,92) ramène à 5 paires. Il est opt-in et **testé en A/B** : le run v5 semblait récupérer v5-09, mais le protocole contrôlé attribue ce gain à **gap 2**, pas à la dédup ; l'effet de la dédup n'est pas établi.
3. **Mises à jour** : `updates` est stocké (schéma 1.7) et **lu au rappel depuis le 20/12/2026** (marques `superseded_by`/`updates`, remplaçant tiré dans le bloc simple, résumé en StoryArc) ; il reste à le mesurer sur une collection qui porte des liens et à évaluer le RP.
4. **Connaissance** : le narrateur lit les souvenirs privés ; `informed_characters`, `state_basis` et les indices de présence sont des **indices**, pas une frontière de connaissance.
5. **Expérience** : 9 pages, 168 clés par défaut, 49 réglages marqués Advanced ; 6 des 8 options de continuité activées par défaut sont cachées en Advanced. Le joueur doit apprendre une quinzaine de concepts avant de voir un souvenir revenir.

**Cinq priorités.**

1. **Finaliser le protocole** : le retrieval (v3/v4/v5, gap 2, top-k 6, variété 0, dédup), un micro-A/B d'extraction, un micro-test de génération, un suivi Gemma 4 IT, un test Muse/GLM, un test DeepSeek 1214, un test synthétique `known`, une boucle RP headless et une boucle RP longue sont faits ; restent le protocole à deux copies et l'évaluation RP TauriTavern.
2. **Trancher la dédup** sur un A/B propre ; `updates` au rappel est **fait le 20/12/2026** (versions, liens, « remplacé par », sans suppression), reste un run réel avec liens.
3. **Premier souvenir + mode simple** : onboarding en 4 étapes, 3 décisions de jeu, presets de campagne.
4. **Rituels de reprise et de confiance** : « Où en étions-nous ? », reçu de mémoire par réponse, brief de session MJ.
5. **Connaissance et continuité** : mode « lentille de personnage », contrôle de continuité avec preuves, à mesurer avant de promettre le secret.

**La phrase à retenir.** VectTauri n'a pas besoin de plus de mémoire ; il a besoin d'une mémoire **mesurée, corrigeable et lisible**.

---

## 1. Méthode et chiffres clés

### 1.1 Ce qui a été examiné

- `README.md` (≈1 340 lignes), `Doc/HISTORIQUE-ET-ROADMAP.md` (≈400 lignes), les 11 documents de `Doc/features/`, les guides de démarrage et les notes techniques.
- `src/index.js` (réglages par défaut), les modules `src/features/{eventbase,lorebase,entity-lore,story-arc,recall-lab,diagnostics,settings-panel,vector-backend,vecttauri}` et les tests associés.
- La suite complète (`npm test`) et la couverture (`npm run test:coverage`), exécutées le 20/12/2026.
- 14 rapports Recall Lab réels (19–20/12/2026), 5 jeux de questions, dont 13 sur la collection Qdrant de 89 événements et 1 pilote sur 166 ; analyse détaillée dans [recall-lab-runs-2026-12-20.md](recall-lab-runs-2026-12-20.md).
- 23 fiches de recherche vérifiées sur arXiv/ACL/OpenAlex/IOS Press, plus 10 travaux 2025–2026 en veille (majoritairement des prépublications ; voir [bibliographie](bibliographie-llm-rp.md)).

### 1.2 Chiffres clés

| Indicateur | Valeur au 20/12/2026 | Commentaire |
|---|---:|---|
| Commits | 2 036 | Du 29/10/2025 au 20/12/2026 |
| Fichiers source | 402 | `src/`, hors `node_modules` |
| Lignes source | ≈ 94 350 | Inclut CSS et vendor |
| Fichiers de tests | 376 `*.test.js` | 388 fichiers dans `tests/` avec fixtures/outils |
| Tests exécutés | 5 980 passés, 6 ignorés | `npm test` vert, 375 fichiers passés + 1 ignoré |
| Couverture | 85,27 % instructions · 80,51 % branches · 90,66 % fonctions · 86,00 % lignes | Relevé du 20/12 (soir), après `updates` au rappel ; le README épingle le relevé du 18/12 (85,22/84,54/79,99/90,00) |
| Planchers critiques | 48 modules | `npm run test:coverage` OK ; 10 modules UI/mountless rapportés |
| Réglages par défaut | 168 clés | `src/index.js` |
| Réglages « Advanced » | 49 marqueurs | `src/features/settings-panel/` |
| Pages | 9 | Action, Core, ChatHistory, AutoSync, WorldInfo, RAG, AgentMode, StoryArc, PublicAPI |
| Documentation produit | 11 docs de fonctionnalités + 6 guides + 4 notes techniques | README français, docs de fonctionnalités en anglais |
| CI | `phase0` (suite + hôtes + couverture + Chromium) ; `webkit-replay` expérimental | E2E non automatisé |

**Ce que ces chiffres ne disent pas.** Ils mesurent la solidité du code et des tests unitaires, pas la qualité du rappel sur une vraie campagne. **En revanche, des runs réels de Recall Lab existent** : 14 rapports (13 sur la collection Qdrant de 89 événements, 1 pilote sur 166), 5 jeux (42, 38, 38, 24, 12 questions), qwen3-embedding-8b, k=10. Ils mesurent la recherche EventBase, pas l'extraction ni la génération. Le principal angle mort n'est donc plus « aucun run », mais **la traçabilité des réglages et la validation croisée**.

### 1.3 Ce que cette revue ne prouve pas

- Les runs sont des dry-runs Recall Lab sur une collection Qdrant réelle avec un embedding réel ; ils ne valident ni le prompt final, ni la génération, ni l'extraction, ni un appel payant de chat.
- Pas d'entretiens utilisateurs ni de mesure de satisfaction de jeu.
- Pas d'audit de sécurité offensif ; les limites de sécurité sont celles documentées par le projet.
- Les prépublications 2026 sont signalées comme telles ; elles orientent des hypothèses, pas des décisions.

---

## 2. Ce que VectTauri sait faire aujourd'hui

### 2.1 La chaîne de mémoire, expliquée simplement

Un LLM ne se souvient pas entre deux appels : il ne lit que le **prompt** qu'on lui envoie. VectTauri construit donc une mémoire **hors du modèle**, puis choisit ce qui revient dans le prompt.

| Étage | Ce que fait VectTauri | Ce que le modèle voit | Instrument de diagnostic |
|---|---|---|---|
| 1. Capturer | Lit le chat par fenêtres, nettoie le texte, suit les messages lus | Rien directement | AutoSync, Check coverage, Text Cleaning |
| 2. Extraire | Un LLM transforme chaque fenêtre en 0–3 événements structurés (schéma 1.7) | Le prompt d'extraction et la fenêtre | Database Browser, logs, coût d'extraction |
| 3. Stocker | Vectorise et range dans Qdrant ou Standard ; construit les liens StoryArc | Rien | Backend health, Embedding calls & cache |
| 4. Retrouver | Recherche dense + BM25/sparse, fusionne, re-classe, filtre, suit les fils | Les événements retenus, formatés | Query Tester, Last retrieval, Recall Lab |
| 5. Composer | Répartit la place entre EventBase, StoryArc, récap, épingles, Story State et lore ; cadre le bloc | Le bloc mémoire final, avec sa balise XML | Diagnostics → Context, Memory budget (bytes) |
| 6. Générer | Le modèle de chat lit le prompt et écrit la réponse | Le prompt complet | Model usage, Token history |

L'important est que **chaque étage peut échouer séparément** : un fait peut être non extrait, stocké mais non retrouvé, retrouvé mais coupé par le budget, injecté mais ignoré par le modèle. C'est pourquoi VectTauri expose plusieurs instruments : ils ne mesurent pas la même chose.

### 2.2 Inventaire par famille

L'inventaire détaillé compte 44 fonctionnalités ; le tableau ci-dessous les regroupe par famille et signale leur statut.

| Famille | Fonctionnalités | Statut |
|---|---|---|
| **A. Ingestion et extraction** | EventBase (schéma 1.7), auto-sync (fenêtre 1 tour, settle lag, branches, nouveaux chats), Vectorize Content (chat/JSONL, plage, reprise, parallélisme, fractionnement), extraction consciente (`Show stored events to the extractor`), nettoyage du texte, tokenizers CJK, profils d'extraction, routage de modèle, évolution des personnages, mémoire sensorielle | Cœur stable ; extraction consciente **opt-in non mesurée** ; évolution/sensoriel opt-in |
| **B. Stockage et backends** | Standard (Vectra via l'hôte), Qdrant local/Cloud, transport Similharity intégré, collections et verrous, archives, branches/fork, export/import, sauvegardes locales, caches, pagination, verrou de tokenizer, numéros de changement, migrations | Stable ; Qdrant requis pour StoryArc, LoreBase, Entity-Lore, Agent Mode |
| **C. Recherche et classement** | Dense + BM25, A1/A2/A3 (EventBase Standard = A1 en pratique ; A3 = hybride Qdrant + re-rank JS par défaut), RRF, re-rank 4 poids, bonus d'ancre, variété d'événements, dédup (fenêtre + contenu), paliers de mémoire, consolidation, rappel des fils/dates, indices d'état/de présence, étiquettes de version, Agent Mode, StoryArc, réutilisation au swipe | Cœur stable ; poids et dédup **partiellement testés** (v3/v4/v5) ; pas de validation croisée ; Agent Mode opt-in |
| **D. Prompt et budgets** | Cadrage fixe, Context prompt, balise XML, format d'injection, position, profils 8k–1M, budget par scène, partage entre blocs, budgets partagé/adaptatif, carte Memory budget (bytes), compression du lore, token history | Défaut/opt-in ; **minima protégés**, estimation 3 octets/jeton, pas de plafond dur |
| **E. Lore, personnages, narration** | LoreBase (Fast/Jev et High Accuracy), choix des entrées, clés/descriptions, tester, import/export ; Entity-Lore (5 sections, 2 appels/entrée, verrous, édits) ; StoryArc (routeur, 7 formes de question, liens, graphe, entités, suggestions de fusion) ; Story State ; Core Facts ; Review story ; relations ; audiences | Opt-in ; dépendances fortes (Qdrant, modèles) ; coûts et latence documentés |
| **F. Pilotage, qualité, API** | Diagnostics (Checks, Backend health, Context, Query Tester), Recall Lab v1/v2, Last retrieval, Database Browser, Chunk Visualizer, Size Inspector, Model usage, Embedding calls & cache, backups, API publique `VectFox`, 6 slash commands, événements `vectfox_*` | Stable ; Recall Lab **runs réels de retrieval** (14 rapports), pas d'extraction/génération ; API publique avec questions d'écriture |

**Lecture.** Le cœur est mature. Les fonctions les plus ambitieuses (StoryArc, LoreBase, Entity-Lore, Agent Mode, extraction consciente, dédup par contenu) sont **opt-in**, ce qui est sain pour le coût et le risque, mais cela signifie que l'expérience complète n'est pas celle d'une installation par défaut.

### 2.3 Ce qui est solide et ne doit pas être cassé

1. **Les événements comme source de vérité** : on ne remplace pas un événement par un résumé ; on le relie, on l'épingle, on le masque. C'est la bonne décision architecturale.
2. **La provenance** : `event_id`, empreintes de messages, positions de fenêtre, audiences, `state_basis`. C'est ce qui permet de diagnostiquer et, demain, de corriger.
3. **La recherche hybride** : dense + BM25, avec A3/Qdrant qui cherche dans toute la collection. C'est ce qui distingue VectTauri d'un simple « top-k d'embeddings ».
4. **La séparation retrieval / génération / budget** : Recall Lab, Last retrieval et Memory budget mesurent des étages différents ; c'est une base saine pour l'évaluation.
5. **Le local-first** : Qdrant local, Ollama, transport intégré, pas de serveur obligatoire ; les clés restent dans le WebView. C'est un argument fort pour le RP privé.
6. **Le multi-langue** : tokenizers CJK, mots vides, pas de mots-clés anglais codés en dur ; le français et le chinois ne sont pas des citoyens de seconde classe.
7. **La discipline de test** : 5 980 tests, 48 planchers de couverture, CI avec hôte épinglé, tests de sécurité des clés, tests de documentation.
8. **L'honnêteté sur les limites** : le README et la roadmap disent ce qui n'est pas mesuré, ce qui est limité, ce qui est abandonné. C'est rare et précieux.

### 2.4 Les ajouts récents (19–20/12) et leur statut

| Ajout | Ce que ça fait | Preuve | Ce qui manque |
|---|---|---|---|
| **Extraction consciente de la mémoire** (`eventbase_memory_aware_extraction`, schéma 1.7) | Montre au modèle jusqu'à 6 événements proches (3 récents, 3 similaires) ; il peut répondre `{"known": "M1"}` pour sauter ou `"updates": "M1"` pour relier | Tests, prompt, run summary, docs | Aucune mesure réelle ; la comparaison de deux extractions (Profile B collection) reste non mesurée ; `updates` est lu au rappel depuis le 20/12/2026 (addendum) ; les fenêtres parallèles ne se voient pas |
| **Recall Lab v2** (comparaison de deux extractions) | Dataset v2 avec groupes « un des deux suffit », `matching` par messages/type/résumé, choix de la collection B, raisons des manqués | Tests, UI, docs | Runs réels de **retrieval** (v2/v3/v4/v5) ; la comparaison de deux extractions (Profile B collection) reste non mesurée ; pas d'éditeur ni de persistance ; EventBase seul |
| **Dédup par similarité de contenu** (`eventbase_dedup_content_similarity`) | Ne garde une paire « doublon » que si le cosinus des vecteurs dépasse le seuil | Tests, docs, runs v3/v5, protocole | Défaut 0 (off) ; seuil dépendant du modèle ; testé en A/B mais non reproduit par le protocole contrôlé (gap 2 explique le gain v5) ; pas de validation croisée |
| **Suggestions de fusion d'entités** | Après un run, propose les noms qui ressemblent à une même personne ; fusionner/refuser/plus tard | Tests, UI, docs | Pas de mesure de précision ; ne détecte pas les surnoms |

**Conclusion.** La frontière du produit est aujourd'hui **la mesure**, pas la fonctionnalité. Ces quatre ajouts sont exactement les bons gestes ; les runs réels existent pour la recherche EventBase, la traçabilité est outillée (snapshot), mais il faut consolider par validation croisée et étendre à l'extraction et à la génération.

### 2.5 Les runs réels (19–20/12/2026)

14 rapports Recall Lab ont été produits : 13 sur la collection Qdrant `...263886d6...` (89 événements, qwen3-embedding-8b, `k=10`, EventBase seul, Agent Mode et Story Arc forcés off, aucune extraction, budget partagé non finalisé) et 1 pilote 42 q sur l'ancienne collection de 166 événements. Les jeux : v3 (38 q, développement), v4 (24 q, tenu à l'écart), v5 (12 q, confirmation), v2 (38 q, avant révision) et le pilote. Le détail, les 14 runs et les limites de méthode sont dans [recall-lab-runs-2026-12-20.md](recall-lab-runs-2026-12-20.md).

| Jeu | Baseline A (R@10 / MRR / contamination / complet) | Meilleur B | B | Δ R@10 | Δ contamination |
|---|---|---|---|---|---:|---:|
| v3 | 0,947 / 0,658 / 12 / 36-38 | `native_rerank + gap 2` | 1,000 / 0,804 / 10 / 38-38 | +0,053 | −2 |
| v4 | 0,854 / 0,696 / 13 / 20-24 | `importance 0,05 + recency 0,05` | 0,938 / 0,735 / 12 / 22-24 | +0,084 | −1 |
| v5 | 0,958 / 0,847 / 4 / 11-12 | `gap 2` (protocole ; le run B utilisait `dedup 0,92`) | 1,000 / 0,845 / 4 / 12-12 | +0,042 | 0 |

**Cinq constats.**

1. **Aucun réglage ne gagne sur les trois jeux.** `native_rerank + gap 2` est le meilleur sur v3, mais sur v4 tenu à l'écart il porte la contamination de 13 à 21. `importance + recency 0,05` gagne v4 (0,938 / 0,735 / 12–13). Le run v5 attribuait son gain à `dedup 0,92` ; le protocole contrôlé le reproduit avec `gap 2`.
2. **La contamination reste le point faible.** v3 : 12 labels interdits sur 19 (63 %), 12 questions touchées ; v4 : 13 sur 48 (27 %), 11 questions ; v5 : 4 sur 24 (17 %), 4 questions. Aucun réglage testé ne la fait baisser de façon robuste.
3. **Les manqués se concentrent sur temporal/thread.** v4 `v17-seuil-0730` (temporal) et `v16-appeler-sam` (thread) résistent aux meilleurs réglages ; v3 `q27-toit` (temporal) est récupéré par `native + gap 2` ; v5 `v5-09` (thread) par `gap 2` dans le protocole contrôlé. StoryArc est forcé off dans Recall Lab : son effet sur ces manqués n'est pas mesuré.
4. **La baseline A n'est pas stable d'un run à l'autre.** v3 : 0,947 / 0,658 / 12 à 21:24, puis 0,921 / 0,789 / 8 à 00:12 ; v4 : 0,854 / 0,696 / 13 à 22:09, puis 0,771 / 0,494 / 17 à 22:13. Les 14 rapports n'enregistrent que les overrides de B, pas le snapshot complet de A ; le format l'ajoute depuis le 20/12. Les comparaisons valides restent **à l'intérieur d'un même run**.
5. **Les runs ne mesurent que le retrieval EventBase.** Pas d'extraction, pas de comparaison de deux extractions, pas de StoryArc/Agent Mode, pas de budget partagé finalisé, pas de génération. `stale` est vide partout : `updates` et la fausse supersession ne sont pas testés.

**Ce que cela change.** La mention « aucun run réel » est retirée. La traçabilité est outillée (snapshot ajouté au rapport) ; la dette se déplace vers **la validation croisée** (v3/v4/v5), **l'extraction** (deux copies) et **la génération**. Les résultats actuels ne justifient pas de changer les défauts : `native_rerank` reste un candidat, pas une évidence ; `dedup 0,92` reste opt-in et non démontrée ; les poids par défaut ne sont pas démontrés optimaux.

#### 2.5.1 Protocole contrôlé (20/12/2026)

Le protocole de retrieval a été exécuté avec un harnais headless qui appelle la vraie `retrieveEvents()` contre la collection Qdrant et les embeddings réels. Il reproduit les runs connus (JS baseline, native-default, native+gap2, native-v4w) et explique la dérive de A : v4 22:13 A = JS baseline, v4 22:09/22:35/22:50 A = native + poids par défaut, v3 00:12 A = native + poids 0,05/0,05. Détail : [recall-lab-protocol-2026-12-20.md](recall-lab-protocol-2026-12-20.md) et [résultats bruts](recall-lab-protocol-results-2026-12-20.json).

| Configuration | v3 (38 q) | v4 (24 q) | v5 (12 q) |
|---|---|---|---|
| `baseline` (JS, poids défaut, dédup 0) | 0,947 / 0,658 / 12 | 0,771 / 0,494 / 17 | 0,708 / 0,358 / 6 |
| `native-default` (native, poids défaut) | 0,921 / 0,779 / 8 | 0,854 / 0,696 / 13 | 0,958 / 0,844 / 5 |
| `native-v4w` (native, 0,05/0,05, gap 10) | 0,921 / 0,789 / 8 | 0,938 / 0,735 / 13 | 0,958 / 0,847 / 4 |
| `current` (native, 0,05/0,05, dédup 0,92) | 0,921 / 0,789 / 8 | 0,938 / 0,735 / 13 | 0,958 / 0,847 / 4 |
| `native-v4w-gap2` | **1,000** / 0,814 / 11 | 0,958 / 0,722 / **24** | **1,000** / 0,845 / 4 |
| `native-v4w-top6` | 0,921 / 0,789 / 9 | 0,854 / 0,722 / 9 | 0,958 / 0,847 / 3 |
| `native-v4w-variety0` | 0,921 / 0,789 / 9 | 0,938 / 0,735 / 13 | 0,958 / 0,847 / 7 |

**Conclusions.**

1. **Le re-rank natif est un gain sur v4/v5, pas sur v3** : JS → natif (poids défaut) fait passer v4 de 0,771 à 0,854 et v5 de 0,708 à 0,958, mais v3 de 0,947 à 0,921. La contamination baisse (12→8, 17→13, 6→5).
2. **Le meilleur réglage cohérent est `native-v4w` / `current`** : natif, poids 0,05/0,05, gap 10, variété 0,15. Les réglages actuels donnent exactement les mêmes résultats ; la dédup 0,92 ne change rien sur ces trois jeux.
3. **`gap 2` est un mode « rappel maximal »** : 1,000 sur v3 et v5, mais 24 contaminations sur v4 (contre 13). À ne pas mettre par défaut.
4. **La dédup 0,92 n'est pas démontrée** : aucun effet sur les configurations natives ; le 1,000 de v5 est reproduit par gap 2, pas par la dédup. Les anciens runs ne permettent pas de lui attribuer les gains.
5. **`top-k 6` et `variété 0` ne sont pas recommandés** : top-k 6 coûte 0,084 de rappel sur v4 ; variété 0 augmente la contamination (v3 8→9, v5 4→7).

**Reste à faire** : protocole complet à deux copies, génération (cohérence, voix, frontières de connaissance), labels `stale`/`updates` et abstention. Le micro-A/B d'extraction est fait ci-dessous.

#### 2.5.2 Extraction consciente — micro-A/B (20/12/2026)

Avec la vraie `extractEvents()` et le vrai modèle d'extraction, sur 13 fenêtres du chat (deepseek) et 2 fenêtres (GPT-6 Luna), sans écriture :

| Modèle | Fenêtres | Appels | Événements off | Événements on | `known` | `updates` | Prompt tokens | Completion tokens |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `deepseek-v4.1-flash` (modèle EventBase actuel) | 13 | 26 | 21 | 25 | **0** | **0** | 144 847 | 17 670 |
| `gpt-6-luna` | 2 | 4 | 2 | 3 | **0** | **3** | 20 498 | 5 370 |

**Conclusions.**

1. **Aucun `known`** sur les 15 paires fenêtre-modèle : le chemin de skip n'est pas démontré.
2. **`updates` dépend du modèle** : 0 avec deepseek, 3 avec GPT-6 Luna. Le prompt fonctionne, mais le modèle EventBase actuel n'émet pas les marqueurs.
3. **Pas de réduction d'événements** : 21 → 25 (deepseek), 2 → 3 (Luna). La mémoire consciente ajoute des liens et parfois des événements ; elle ne supprime pas de doublons dans cet échantillon.
4. **Coût** : +~1 000 jetons d'entrée par fenêtre (deepseek), +~750 (Luna).
5. **Décision** : garder le réglage opt-in ; avec le modèle actuel, c'est un coût sans bénéfice mesuré ; avec GPT-6 Luna, les liens apparaissent, les skips restent à prouver.

Détail : [recall-lab-extraction-2026-12-20.md](recall-lab-extraction-2026-12-20.md) et [résultats bruts](recall-lab-extraction-results-2026-12-20.json).

#### 2.5.3 Génération — micro-test partiel, bloqué par le fournisseur (20/12/2026)

Tentative de micro-test QA ancré sur v5-01..v5-04 avec `gpt-6-luna` : top 10 par recherche dense, réponse avec ou sans bloc mémoire, juge LLM. Résultat : **2 questions sur 4**.

| Question | Avec mémoire | Sans mémoire |
|---|---:|---:|
| v5-01 — atmosphère spirituelle | 1 | 1 |
| v5-02 — Shiki / Chisa | **2** | **0** |
| v5-03 — consigne dans le bus | bloquée (filtre de sécurité) | bloquée |
| v5-04 — prise de Shiki | bloquée (filtre de sécurité) | bloquée |

**Lecture.** Le bloc mémoire est utilisé pour un fait précis (v5-02) ; sur l'ambiance (v5-01), le gain est moins net et le juge confond des détails venus d'autres souvenirs avec des inventions. **Ce n'est pas une évaluation RP** : pas de voix, d'agence, de cohérence de scène ni de revue humaine.

**Risque produit.** Un fournisseur avec filtre de sécurité peut refuser le bloc mémoire d'un chat adulte, même pour une question anodine. Il faut prévoir une rédaction/expurgation ou un modèle compatible.

Détail : [recall-lab-generation-2026-12-20.md](recall-lab-generation-2026-12-20.md) et [résultats bruts](recall-lab-generation-results-2026-12-20.json).

#### 2.5.4 Suivi Gemma 4 IT (20/12/2026)

`google/gemma-4-31b-it` a été testé sur les mêmes 13 fenêtres d'extraction et les 4 questions de génération, sans Glistening Gem/nokeep.

| Volet | Résultat |
|---|---|
| Extraction (13 fenêtres) | 0 `known`, **2 `updates`**, 25 événements `off` / 24 `on`, 145 254 / 16 817 jetons |
| Mêmes 2 fenêtres que GPT-6 Luna | Gemma 1 lien, GPT-6 Luna 3 liens |
| Génération (4 questions) | passe les 4 prompts ; avec/sans : v5-01 1/1, v5-02 2/0, v5-03 **1/0**, v5-04 **1/0** |
| Filtre | Gemma passe v5-03/v5-04 ; le juge GPT-6 Luna a bloqué sur la réponse de v5-04 (jugée par Gemma) |

**Lecture.** Gemma 4 IT est un **candidat viable** pour le chat adulte (il passe les prompts bloqués) et pour l'extraction (2 `updates`, coût proche de deepseek). Il n'est **pas décisif** : `known` reste à 0, GPT-6 Luna produit plus de liens sur les fenêtres communes, et Gemma n'est pas « non censuré » par nature — IT = instruction-tuned. Détail : [recall-lab-gemma-2026-12-20.md](recall-lab-gemma-2026-12-20.md).

#### 2.5.5 Muse Ember 1.1 et GLM 5.3 Flash (20/12/2026)

Testés sur 3 fenêtres d'extraction et 3 questions de génération (v5-02, v5-03, v5-04), sans Glistening Gem/nokeep. Les deux modèles **pensent obligatoirement** : `reasoning_effort: none` et `thinking: disabled` sont refusés. Pour GLM, `reasoning_effort: low` est le mode direct le plus proche d'un « sans thinking ».

| Mode | Extraction (3 fenêtres) | Génération (v5-02 / 03 / 04) |
|---|---|---|
| Muse Ember 1.1 thinking | 0/3 valide (2 troncatures à 4 096, 1 blocage) | 2 / bloqué / bloqué |
| GLM 5.3 Flash thinking | 0/3 valide (3 troncatures à 4 096, 76–91 s/appel) | **2 / 2 / 2** |
| **GLM 5.3 Flash low** | **5 événements, 2 `updates`, 0 `known`, ~14 s/appel** | 2 / 2 / 0 |

**Lecture.**

1. **GLM 5.3 Flash thinking est le meilleur modèle de génération testé** (2/2/2), mais son thinking est obligatoire, long (jusqu'à 1 415 caractères de raisonnement) et lent.
2. **Le thinking aide pour v5-04** : GLM low tombe à 0, GLM thinking obtient 2.
3. **L'extraction en thinking est inutilisable à 4 096 jetons** (troncature) ; GLM low est valide (5 événements, 2 `updates`, 0 `known`) mais plus lent que Gemma 4 IT.
4. **Muse Ember 1.1 n'est pas recommandé** : thinking obligatoire, extraction tronquée, génération adulte bloquée sur v5-03/v5-04.
5. **`known` reste à 0** pour tous les modèles ; v5-04 avait `expectedInTop10 = 0/1`.

Détail : [recall-lab-thinking-2026-12-20.md](recall-lab-thinking-2026-12-20.md).

#### 2.5.6 DeepSeek 4.1 Flash 1214 et 1214-uncensored (20/12/2026)

Testés avec et sans variante `:thinking`, sur 3 fenêtres d'extraction et 3 questions de génération, sans Glistening Gem/nokeep. Ici, le **sans thinking est disponible** (mode par défaut) ; `:thinking` est une variante explicite.

| Mode | Extraction (3 fenêtres) | Génération (v5-02 / 03 / 04) |
|---|---|---|
| `1214` | 6 événements, 1 `updates`, 0 `known` | 1 / 2 / 2 |
| `1214:thinking` | 1/3 valide (troncatures), 1 `updates` | 2 / 1 / 2 |
| **`1214-uncensored`** | **7 événements, 2 `updates`, 0 `known`** | 2 / 2 / 0 |
| **`1214-uncensored:thinking`** | 2/3 valide, 3 `updates` | **2 / 2 / 2** |

**Lecture.**

1. **`1214-uncensored:thinking` obtient 2/2/2**, comme GLM 5.3 Flash thinking ; aucun blocage de filtre sur ces 3 questions.
2. **Le thinking aide pour v5-04 chez l'uncensored** (0 → 2) ; chez le base, il échange v5-02 contre v5-03 (1/2/2 → 2/1/2).
3. **Extraction : utiliser le sans thinking.** `1214-uncensored` donne 7 événements, 2 `updates`, 0 `known` (~10 s/appel) ; le base 6 événements, 1 `updates`. En thinking, l'extraction est tronquée à 4 096 jetons (base 2/3, uncensored 1/3) et prend 32–43 s/appel.
4. **`known` reste à 0** pour tous les modes ; v5-04 avait `expectedInTop10 = 0/1`.

Détail : [recall-lab-deepseek-1214-2026-12-20.md](recall-lab-deepseek-1214-2026-12-20.md).

#### 2.5.7 Test synthétique `known` (20/12/2026)

Objectif : vérifier si le skip `{"known":"M1"}` fonctionne, après 0 `known` sur toutes les fenêtres réelles. On reprend une fenêtre stockée avec **ses propres événements dans le bloc mémoire**.

| Modèle | 64–65 (off / on / `known`) | 92–93 (off / on / `known`) |
|---|---|---|
| DeepSeek 1214-uncensored | 3 / 1 / **2** (M1, M2) | 2 / 2 / 0 |
| DeepSeek 1214 base | 3 / 0 / **2** (M1, M2) | 1 / 2 / 0 |
| Gemma 4 IT | 3 / 3 / 0 | 1 / 1 / **1** (M2) + **1 `updates`** |
| GLM 5.3 Flash low | 2 / 0 / 0 (sortie vide) | 2 / 0 / **2** (M1, M2) |

**Lecture.**

1. **Le chemin `known` fonctionne** : DeepSeek 1214 base/uncensored sautent les deux événements de 64–65 ; Gemma saute M2 et lie M1 sur 92–93 ; GLM low saute les deux sur 92–93.
2. **Le comportement dépend du modèle et de la fenêtre** : DeepSeek ne saute pas sur 92–93 ; Gemma ne saute pas sur 64–65 ; GLM low sort vide sur 64–65.
3. **Les 0 `known` des fenêtres réelles s'expliquent** : elles ne répétaient pas exactement un événement stocké ; le skip n'était pas cassé.
4. **Le cas idéal existe** : Gemma sur 92–93 saute l'événement déjà connu **et** lie l'événement modifié via `updates`.
5. **Le gain réel reste à mesurer** : le test prouve le mécanisme, pas l'utilité sur les fenêtres réelles ; le protocole à deux copies reste la prochaine étape.

Détail : [recall-lab-known-2026-12-20.md](recall-lab-known-2026-12-20.md).

#### 2.5.8 Boucle RP headless A/B (20/12/2026)

Première boucle RP avec des tours neufs : 6 tours neutres au lycée, générés par DeepSeek 1214-uncensored thinking, puis extraits en A (mémoire consciente OFF) et B (ON) avec DeepSeek 1214-uncensored sans thinking.

| Bras | Événements | `known` | `updates` |
|---|---:|---:|---:|
| A — OFF | **10** | 0 | 0 |
| B — ON | **9** | **0** | **0** |

**Lecture.**

1. **Aucun `known` ni `updates`** sur 6 tours neufs. B avait pourtant 5–6 voisins mémoire par tour, dont les promesses pertinentes.
2. Les nouveaux tours ajoutaient chaque fois des détails nouveaux ; le modèle n'a rien jugé « déjà connu ».
3. B a 1 événement de moins que A, mais **ce n'est pas un skip** (`known` = 0) : variation de génération.
4. **Conclusion provisoire** : la mémoire consciente est **utile en laboratoire, rare en RP neuf**. Le skip ne se déclenche que si le modèle restate un fait stocké sans rien ajouter ; les `updates` exigent un remplacement explicite.
5. Ce n'est pas la partie TauriTavern : scène neutre, prompt/preset simplifiés, retrieval de génération par cosinus top 6, 6 tours.

Détail : [recall-lab-rp-headless-2026-12-20.md](recall-lab-rp-headless-2026-12-20.md).

#### 2.5.9 Boucle RP longue avec rappels volontaires (20/12/2026)

15 tours neufs, même dispositif A/B, avec des rappels volontaires : promesse répétée mot pour mot (tours 4 et 6), promesse modifiée (tour 7), autres rappels (11, 14).

| Bras | Événements | `known` | `updates` |
|---|---:|---:|---:|
| A — mémoire consciente OFF | **20** | 0 | 0 |
| B — mémoire consciente ON | **18** | **0** | **1** |

**Lecture.**

1. **`updates` fonctionne en RP réel** : au tour 7, la promesse change pour une maison séparée ; B lie le nouvel événement à la promesse du tour 4. A stocke le changement comme un nouvel événement, sans lien.
2. **`known` reste à 0 malgré des répétitions mot pour mot** (tours 4 et 6) : chaque scène ajoute du contexte nouveau (Chisa témoin, famille de Mikan, réaction de Shiki), donc le modèle ne juge pas la fenêtre « déjà connue ».
3. **Le skip `known` est un outil de propreté de stockage, pas un mécanisme fréquent en RP.** Le vrai intérêt de la mémoire consciente est **`updates`**.
4. **Conséquence** : `updates` est lu au rappel depuis le 20/12/2026 (addendum) ; le gain réel reste à mesurer sur une collection qui porte des liens.
5. B a 2 événements de moins que A, mais ce n'est pas un skip (`known` = 0).

Détail : [recall-lab-rp-long-2026-12-20.md](recall-lab-rp-long-2026-12-20.md).

### 2.6 Limites structurelles

1. **Preuve partielle et traçabilité.** 14 runs réels de Recall Lab existent (13 sur 89 événements, 1 pilote sur 166 ; qwen3-embedding-8b), complétés par un protocole contrôlé de retrieval, un micro-A/B d'extraction, un micro-test de génération, un suivi Gemma 4 IT, un test Muse/GLM, un test DeepSeek 1214, un test synthétique `known`, une boucle RP headless et une boucle RP longue ; le protocole d'extraction complet à deux copies et l'évaluation RP TauriTavern restent à faire. La baseline A n'était pas constante d'un run à l'autre (v3 0,947/12 vs 0,921/8 ; v4 0,854/13 vs 0,771/17), ce que le protocole a expliqué. Les 14 rapports n'enregistrent que les overrides de B, pas le snapshot complet de A ; le format l'ajoute depuis le 20/12. Aucun label `stale`, donc la fausse supersession et `updates` ne sont pas testés.
2. **Dédup trop large, remède non tranché.** La règle « même type + casting commun ≥ 60 % + fenêtre proche » a déclaré 80 paires doublons sur 89 événements ; elle a écarté un événement attendu. Le garde-fou par contenu (0,92) ramène à 5 paires. Les runs B semblaient récupérer `v5-09` et ajouter de la contamination sur v3 ; le protocole contrôlé ne reproduit pas ces effets et attribue le `1,000` de v5 à `gap 2`. Il reste opt-in et non démontré.
3. **`updates` lu au rappel depuis le 20/12/2026.** Le lien est consommé (`superseded_by`/`updates`, remplaçant tiré ou résumé, fausse supersession résolue dans Recall Lab) ; il n'y a toujours pas de `valid_from`/`valid_to`, et le run réel avec liens reste à faire.
4. **Connaissance par heuristique.** `informed_characters`, `state_basis`, les indices de présence et les audiences guident le modèle, mais le narrateur reçoit quand même les souvenirs privés. Il n'y a pas de mode Strict/Tagged.
5. **Budgets non durs.** Les minima protégés (premier événement, tête + première ligne StoryArc, dernier récap, premier pick lore) restent entiers et peuvent dépasser la cible ; les octets EventBase incluent cadrage, RAG et XML ; l'estimation 3 octets/jeton est approximative.
6. **Coût et latence partiellement observés.** Les embeddings sont hors ledger USD ; les compteurs sont de session ; le prompt d'extraction est renvoyé à chaque fenêtre (≈3 500 jetons d'entrée par fenêtre selon les notes de la roadmap) ; StoryArc et Entity-Lore ont des coûts documentés mais non mesurés sur une campagne complète.
7. **UX trop lourde.** 168 clés, 49 réglages Advanced, 9 pages, 6 des 8 options de continuité par défaut cachées en Advanced ; l'onboarding demande deux profils, un backend, un tokenizer et un premier vectorize. La valeur arrive après une configuration d'ingénieur.
8. **Évaluation incomplète.** Les runs réels mesurent le bloc EventBase, pas LoreBase, Summarizer, Core Facts, Story State ni StoryArc ; le micro-A/B d'extraction mesure les marqueurs et les jetons, pas le rappel après extraction ; ils ne mesurent pas la qualité de génération, la voix, la cohérence ou le plaisir. Pas de persistance des datasets/rapports, pas d'éditeur ; les 14 rapports n'avaient pas de snapshot, le format l'ajoute depuis le 20/12.
9. **Dette documentaire.** La roadmap §1.6 et §3.1 n°4 disaient « schéma 1.6 » alors que le README et le code sont en 1.7 (corrigés dans cette revue) ; §2.2 listait encore le planner payé avant vérification (corrigé) ; les traductions `README_JP/KR/ZH` sont périmées ; README français, docs de fonctionnalités en anglais ; certaines dates/chiffres sont à re-citer avec leur contexte.
10. **Écarts doc↔code.** Corrigés dans cette revue : Method/A2 et re-rank A3 (README, `search.md`), schéma 1.7 (roadmap), planner payé avant vérification (roadmap), ordre de grandeur des candidats, et libellés de temps relatif (`eventbase.md`). Restent ouverts : les traductions `README_JP/KR/ZH` et quelques mentions historiques de 1.6 dans la roadmap. Ces écarts sont plus gênants que des bugs : ils font croire à un comportement qui n'est pas celui du code.
11. **Sécurité et confidentialité.** Clés en clair dans le store WebView, monkey-patch de `fetch`, Qdrant sans auth, injection de prompt via chats/lorebooks/collections non auditée comme surface propre, pas de multi-utilisateur. Le modèle de menace est mono-utilisateur et local.
12. **Trous de test/CI.** E2E non automatisé ; gates hôte sautés localement sans `ST_ROOT` ; 10 modules UI/mountless non gatés (dont `settings-panel.js` à 0 %, `local-backups.js` à 4 %) ; `local-backups.js` sans test direct ; flake `search-requests-carry-signal` sans cause connue.
13. **Jeux de données petits et manuels.** 38, 24 et 12 questions ; un chat ; un modèle d'embedding ; 89 événements ; labels écrits à la main ; v3 n'a que 19 labels interdits ; aucun `stale` ; pas de significativité statistique. Les écarts de 0,04–0,08 sont des signaux, pas des preuves.

### 2.7 Ce que VectTauri ne fait pas — et ne doit pas faire

- **Pas un tracker d'état temps réel** (PV, inventaire, quêtes) : c'est le rôle de MVU ou d'une extension dédiée. VectTauri peut s'y intégrer via l'API publique, pas le remplacer.
- **Pas un moteur de règles** ni un lanceur de dés : les règles restent dans World Info ou dans l'application de table.
- **Pas un résumé glissant unique** : la roadmap a écarté cette route pour de bonnes raisons (perte de détail, dérive).
- **Pas un graphe serveur complet / GraphRAG client sans banc** : StoryArc est un graphe local de liens et de routage, pas une vérité.
- **Pas de suppression comme politique de mémoire** : on relie, on marque, on épingle, on masque ; on ne décroît pas jusqu'à supprimer.
- **Pas de multi-utilisateur ni d'authentification** dans l'extension : l'isolation par persona/collection est un garde-fou d'ergonomie, pas une frontière de sécurité.

---

## 3. Ce que dit la recherche

### 3.1 Carte des travaux

| Travail | Ce qu'il montre | Ce que ça implique pour VectTauri |
|---|---|---|
| **Lewis et al., 2020, RAG** | Mémoire paramétrique + index non paramétrique ; retrieval et génération sont deux problèmes distincts | EventBase est la mémoire non paramétrique ; Recall Lab mesure la récupération, pas la fidélité de la réponse |
| **Liu et al., 2024, Lost in the Middle** | L'information au milieu d'un long contexte est moins bien utilisée, même par les modèles « long contexte » | L'ordre et la position des blocs comptent ; tester la position (Core Facts/Story State aux extrémités, EventBase au milieu) |
| **Packer et al., 2023, MemGPT** | Gestion de contexte virtuel inspirée des OS ; hiérarchie mémoire rapide/lente | Story State/Core Facts = contexte de travail, EventBase = archive ; l'auto-édition doit être bornée et auditable |
| **Park et al., 2023, Generative Agents** | Flux de mémoire, récupération par récence/importance/pertinence, réflexions | Les poids de re-rank et le Summarizer s'en inspirent ; la réflexion est une piste (résumés d'arcs), à condition de vérifier la fidélité |
| **Zhong et al., 2024, MemoryBank** | Oubli et renforcement selon le temps et l'importance | Les paliers 12/120 messages et la décote de récence sont une politique d'oubli ; la rendre explicite et testable |
| **Maharana et al., 2024, LoCoMo** | Dialogues très longs (35 sessions) ; les LLM échouent sur la temporalité et la causalité | Les benchmarks QA ne suffisent pas ; il faut des questions de causalité et de chronologie dans Recall Lab |
| **Wu et al., 2025, LongMemEval** | Cinq capacités : extraction, multi-sessions, temporalité, mises à jour, abstention ; chute d'environ 30 % en long terme | Feuille de route pour Recall Lab : ajouter abstention, mises à jour, temporalité, multi-sessions |
| **Xu et al., 2025, A-MEM** | Notes liées, évolution de la mémoire, Zettelkasten | `updates` est une version artisanale ; il faut typer les liens et conserver la version précédente |
| **Chhikara et al., 2025, Mem0** | Extraction/consolidation/récupération ; gains de coût et de latence sur LoCoMo | La consolidation et le coût sont des critères de conception ; les chiffres ne se transfèrent pas au RP |
| **Gutiérrez et al., 2024, HippoRAG** | Graphe de connaissances + Personalized PageRank pour la QA multi-sauts | Piste pour les questions « comment X est-il lié à Y ? » ; le graphe a un coût et des erreurs d'arêtes |
| **Edge et al., 2024, GraphRAG** | Graphe d'entités + résumés de communautés pour les questions globales | Piste pour « résume toute l'histoire » ; préprint, coût élevé, dérive des résumés |
| **Lu et al., 2026, SEEM** | Mémoire épisodique structurée, provenance, expansion inverse | Les champs EventBase sont des cadres d'événements avant la lettre ; la provenance est la clé |
| **Shao et al., 2023, Character-LLM ; Wang et al., 2024, RoleLLM ; Wang et al., 2024, InCharacter ; Tu et al., 2024, CharacterEval** | Role-play par expériences, profils, style, personnalité ; évaluation multi-dimensionnelle | Entity-Lore doit inclure des expériences et une voix, pas seulement des traits ; évaluer la fidélité, pas seulement le rappel |
| **Zhu et al., 2023, CALYPSO** | LLM comme assistant du MJ, pas MJ autonome ; étude formative | La bonne posture est celle d'un assistant de mémoire pour le MJ/le joueur, qui préserve l'agence |
| **De Langis et al., 2026, Mary** | Les LLM représentent l'incohérence mais échouent à la signaler ; les violations de traits sont les plus difficiles | Ne pas faire confiance à un juge LLM global pour la cohérence ; cibler des traits précis et garder une revue humaine |
| **Singh et al., 2025, Agentic RAG** | Taxonomie des agents de récupération ; évaluation, mémoire, efficacité, gouvernance | Agent Mode et StoryArc sont des formes d'Agentic RAG ; chaque boucle coûte et ajoute des points de défaillance |
| **Es et al., 2024, RAGAS** | Évaluation sans référence de la pertinence, de la fidélité et de la qualité | Compléter Recall Lab par une mesure de génération ; attention aux biais du juge LLM |
| **ReverieMem, 2026 (préprint)** | Mémoire bornée par la perspective ; faits étiquetés par visibilité ; +34,6 pts de frontières de connaissance | Soutient un mode « lentille de personnage » ; à mesurer avant de promettre le secret |
| **MemRole, 2026 (préprint)** | Mémoire → décision : contexte, activation, plan de réponse | La mémoire doit nourrir la décision du personnage, pas seulement le rappel de faits |
| **NarraWorld, 2026 (préprint)** | Quatre vues : faits, croyances, développements ouverts, branches ; hiérarchie scène → intrigue → récit | Meilleure description de ce que pourraient devenir StoryArc/Story State sans remplacer les événements |
| **CertMem, 2026 (préprint)** | Réponses « certaines » sous conflits ; « je ne sais pas » plutôt qu'une version fausse | Cadre pour la supersession et les conflits ; complète `updates` et `state_basis` |
| **StoryBench, 2025 (préprint)** | Benchmark de mémoire longue en fiction interactive à embranchements | Idées de questions pour Recall Lab : conséquences, retour arrière, dépendances |
| **ConStory-Bench, 2026 (préprint)** | Taxonomie des incohérences narratives ; erreurs factuelles/temporelles au milieu des récits | Grille pour un futur contrôle de continuité ; un juge global ne suffit pas |

La bibliographie complète (23 fiches détaillées + 10 prépublications) est dans [bibliographie-llm-rp.md](bibliographie-llm-rp.md).

### 3.2 Cinq enseignements

1. **La mémoire est un pipeline, pas un sac de vecteurs.** Indexation, récupération et lecture sont trois étapes ; VectTauri les instrumente déjà, mais ne mesure encore que la deuxième.
2. **La mémoire événementielle est un bon pari.** Les événements structurés avec cause, résultat, acteurs et provenance sont plus proches de la narration que des résumés ou des chunks bruts. La recherche sur la mémoire épisodique (SEEM, NarraWorld) va dans ce sens.
3. **La qualité de récupération ne prédit pas la qualité de génération.** Un événement peut être retrouvé et mal utilisé ; il faut mesurer la fidélité, la cohérence, la voix et l'agence.
4. **Les deux fronts sont la connaissance et la mise à jour.** « Qui sait quoi » (ReverieMem, Mary) et « quelle version est vraie ? » (LongMemEval, CertMem, A-MEM) sont les problèmes les plus spécifiques au RP long-cours.
5. **Les benchmarks QA ne se transfèrent pas au RP.** LoCoMo, LongMemEval, BEIR et RAGAS mesurent des tâches différentes ; il faut construire un banc de campagne, avec des questions de croyance, de secret, de trait, de retcon et de temporalité.

### 3.3 Ce que la littérature ne prouve pas

- Les poids de re-rank de VectTauri (0,55/0,20/0,15/0,10) ne sont pas validés sur des campagnes RP.
- StoryArc ne bat pas nécessairement la recherche hybride simple en RP ; les graphes sont évalués sur du QA multi-sauts ou de la cohérence, pas sur le plaisir de jeu.
- LoreBase ne bat pas nécessairement les déclencheurs par mots-clés en RP ; les études RP sont qualitatives ou statiques.
- L'extraction consciente (`updates`) ne réduit pas nécessairement les contradictions en RP ; LongMemEval teste des faits utilisateur, pas des croyances de personnages.
- « Plus de mémoire » n'est pas nécessairement mieux : Lost in the Middle suggère qu'un long contexte dilue ; plus de souvenirs peut produire plus de spoilers et de répétitions.
- Les juges LLM ne sont pas fiables pour la voix et la cohérence ; Mary montre des angles morts précis.
- Il n'existe pas de benchmark public de cohérence de campagne JDR, de mémoire multi-personnages ou de RP en français.

### 3.4 Lectures prioritaires

1. **Lewis et al., 2020, RAG** — la base conceptuelle.
2. **Liu et al., 2024, Lost in the Middle** — l'ordre et la position comptent.
3. **Park et al., 2023, Generative Agents** — la récupération par récence/importance/pertinence et la réflexion.
4. **Xu et al., 2025, A-MEM** — la mémoire comme réseau de notes liées, avec évolution.
5. **Wu et al., 2025, LongMemEval** — la meilleure feuille de route d'évaluation (mises à jour, abstention, temporalité, multi-sessions).
6. **ReverieMem, 2026 ; MemRole, 2026 ; NarraWorld, 2026** — la veille la plus proche du RP long-cours, à lire comme des hypothèses.
7. **De Langis et al., 2026, Mary** — à lire avant de faire confiance à un juge LLM de cohérence.

---

## 4. Améliorer les fonctionnalités existantes

### 4.1 Priorités

| Priorité | Action | Pourquoi | Effort | Indicateur de succès |
|---|---|---|---|---|
| **P0** | **Finaliser le protocole** : protocole extraction à deux copies et génération RP ; le retrieval, un micro-A/B d'extraction, un micro-test QA, un suivi Gemma, un test Muse/GLM, un test DeepSeek 1214, un test `known`, une boucle RP headless et une boucle RP longue sont faits | Le retrieval est validé ; le skip `known` fonctionne en synthétique mais reste rare en RP ; 1 `updates` sur 15 tours ; GLM thinking et DeepSeek 1214-uncensored thinking obtiennent 2/2/2 en génération ; le gain réel et la génération RP TauriTavern restent non mesurés | S–M | 1 rapport A/B par volet ; décision écrite |
| **P0** | **Trancher la dédup** : tester 0,90/0,92/0,94 sur v3/v4/v5 ; seuil par modèle ; ne pas activer par défaut sans validation croisée | Le gain v5 est reproduit par gap 2, pas par la dédup ; 80 paires / 89 événements | S–M | Rappel@10 et contamination mesurés sur les trois jeux |
| **P0** | **Recall Lab : persistance, éditeur, registre d'expériences** (snapshot des réglages fait le 20/12) | JSON-only, pas de bibliothèque ; le snapshot est dans le JSON mais pas encore archivé | S–M | 3 datasets conservés ; runs comparables |
| **P0** | **Documentation** : traductions périmées, politique de langue (les écarts Method/A2, re-rank A3, schéma 1.7, planner et temps relatif sont corrigés le 20/12) | Les écarts doc↔code font croire à un comportement qui n'est pas celui du code | S | Tests de vérité documentaire verts ; docs cohérentes |
| **P1** | **Exploiter `updates` au rappel** : « remplacé par », chaîne avant → maintenant, pas de suppression — **fait le 20/12/2026** (reste un run réel avec liens) | Faits périmés ; risque de contradiction | M | Fausse supersession en baisse ; pas de perte de rappel |
| **P1** | **Abstention / confiance** : si aucun souvenir ne passe un seuil calibré, le dire au modèle | LongMemEval ; Self-RAG ; réduire les inventions | M | Moins de réponses inventées ; mesure sur questions d'abstention |
| **P1** | **Évaluation full-stack** : LoreBase, StoryArc, Story State, Core Facts dans la mesure | Recall Lab ne mesure que EventBase | M | Un rapport par bloc ; pas seulement le retrieval |
| **P1** | **Coût par tour et par campagne** : embeddings inclus quand connus, sinon « inconnu » | Factures et latence opaques | M | Coût par 100 messages ; alerte de budget |
| **P1** | **Tokenizer réel dans les budgets** | 3 octets/jeton est approximatif en français/CJK | M | Écart budget estimé/réel réduit |
| **P2** | **Qualité StoryArc/LoreBase** : mesurer, pas ajouter | Coûts et latence ; pas de preuve RP | M–L | Bench dédié ; décisions de seuils |
| **P2** | **Connaissance et continuité** : lentille de personnage, contrôle de continuité | Le narrateur voit tout ; les incohérences sont le sujet | L | Banc de fuites ; précision > 80 % sur set étiqueté |

### 4.2 Le protocole contrôlé (retrieval, micro-extraction, Gemma, Muse/GLM, DeepSeek 1214, test `known`, boucles RP headless et longue faits ; génération RP TauriTavern à faire)

**Objectif.** Les chiffres de retrieval sont produits et validés (voir §2.5.1 et [le protocole](recall-lab-protocol-2026-12-20.md)). Le micro-A/B d'extraction est fait (§2.5.2), la génération a un micro-test partiel (§2.5.3), un suivi Gemma 4 IT (§2.5.4), un test Muse/GLM (§2.5.5), un test DeepSeek 1214 (§2.5.6), un test synthétique `known` (§2.5.7), une boucle RP headless (§2.5.8) et une boucle RP longue (§2.5.9) ; il reste le protocole complet à deux copies et l'évaluation RP TauriTavern.

**Étapes.**

1. **Le snapshot est ajouté (20/12)** : réglages effectifs A/B, hashes, dataset, backend, embedding, version. Vérifier sur un run réel ; le commit n'est pas embarqué à l'exécution.
2. **Baseline propre (faite)** sur v3, v4 et v5 avec des réglages connus et identiques ; le harnais a reproduit les baselines JS et natives, et expliqué la dérive de A.
3. **Croisement (fait)** sur les trois jeux, sans changer les datasets :
   - `importance 0,05 + recency 0,05` (gagnant v4) ;
   - `native_rerank + gap 2` (gagnant v3, à confirmer sur v4/v5) ;
   - `gap 2` (gagnant v5/v3, contamination v4) ;
   - `dedup_content_similarity 0,92` (non démontrée) ;
   - `event_variety 0` (à tester) ;
   - combinaisons des trois premiers.
4. **A/B top-k (fait)** : profil B `{"eventbase_retrieval_top_k": 6}`. Vérifier `recallAll` avant `recallAtK` (avec K=10, B n'a que 6 événements) et la contamination. Résultat : pas un gain net.
5. **A/B extraction consciente** : dupliquer le chat, lire la copie 1 avec le réglage off et la copie 2 avec on ; lancer Recall Lab v2 avec la collection B. Compter les faits « non stockés » et les « quasi-manqués ».
6. **Mesurer la génération** sur un petit set : cohérence, frontières de connaissance, voix, agence ; revue humaine ou juge calibré, pas un score unique.
7. **Écrire une note de décision** : décision, hypothèse, dataset, protocole, tableau A/B, limites, prochaine question. Replier le résultat dans la roadmap §7.

**État.** Les étapes 1–4 sont faites (voir §2.5.1 et [le protocole](recall-lab-protocol-2026-12-20.md)). L'étape 5 a un micro-A/B (§2.5.2) et un test `known` (§2.5.7) ; l'étape 6 a un micro-test QA partiel (§2.5.3), un suivi Gemma 4 IT (§2.5.4), un test Muse/GLM (§2.5.5), un test DeepSeek 1214 (§2.5.6), une boucle RP headless (§2.5.8) et une boucle RP longue (§2.5.9). Restent le protocole complet à deux copies et l'évaluation RP TauriTavern.

**Garde-fous.** Une variable à la fois ; comparaisons A/B **dans un même run** ; v4 et v5 restent tenus à l'écart ; pas de changement de modèle d'embedding en cours de route ; pas de dataset privé ; pas de conclusion statistique sur 12–38 questions ; les embeddings de requête peuvent être facturés.

### 4.3 Indicateurs à suivre

| Étage | Indicateurs |
|---|---|
| Extraction | taux de `[]`, événements par fenêtre, doublons, faux skips, liens `updates` corrects, validité du schéma |
| Récupération | Recall@K, recallAll, MRR, nDCG@K, contamination, fausse supersession, octets injectés |
| Génération | erreurs de continuité, violations de frontières de connaissance, fidélité à la voix, répétition, cohérence, note du joueur |
| Coût / latence | jetons par réponse, coût par 100 messages, p95 de latence, taux d'échec, cache |
| UX | temps jusqu'au premier souvenir, complétion de l'onboarding, nombre de réglages modifiés, usage du reçu/recap, confiance déclarée |

---

## 5. Nouvelles fonctionnalités pour le jeu de rôle

### 5.1 Ce qui manque le plus

Les « jobs to be done » les mieux servis sont la cohérence des PNJ (si Qdrant + StoryArc + LoreBase + Entity-Lore) et le diagnostic. Les moins servis sont **reprendre une campagne**, **préparer une session de MJ**, **tenir une table de groupe** et **comprendre pourquoi l'IA se souvient**. Le paradoxe : plus la campagne est longue, plus ces rituels sont utiles, et moins ils sont outillés.

### 5.2 Propositions

| Horizon | Proposition | Problème résolu | Ce qu'elle réutilise | Effort / risque | Indicateur |
|---|---|---|---|---|---|
| **Quick win** | **« Premier souvenir »** : onboarding en 4 étapes, proposer Standard pour le premier chat, vectorisation d'un extrait, test d'une question, reçu | La valeur arrive après une configuration d'ingénieur | Checks, Test connection, Vectorize, Query Tester | S / faible | ≥70 % des nouvelles installations atteignent un premier test |
| **Quick win** | **Reçu de mémoire** sous chaque réponse : « 3 souvenirs · 1 fil » → détail + « pourquoi ? » | Confiance ; « pourquoi l'IA a dit ça ? » | Trace finalisée, Last retrieval, Reply Lore | M / moyen | Taux d'ouverture ; confiance déclarée |
| **Quick win** | **« Où en étions-nous ? »** : précédemment local (15–30 événements, fils ouverts, Story State, derniers messages) | Reprise après une pause | Summarizer, thread status, Story State, budget | M / faible | Usage après >24 h ; reprise d'un fil |
| **Quick win** | **Brief de session MJ** : événements clés, fils, PNJ, relations, questions à poser, export Markdown | Préparation de session | Review story, Entity-Lore, Entity, Story State | M / faible | Usage hebdomadaire ; temps de préparation |
| **Quick win** | **Mémoire de la branche** : dialogue unique à l'ouverture d'une branche (copier le parent, repartir de zéro, lire tout) | Rollback incompris | Fork, auto-sync, refus de purge | S–M / faible | % de branches avec mémoire active avant la première réponse |
| **Moyen terme** | **Mode simple** : 3 décisions (Mémoire, Continuité, Synchronisation), 3 presets (Découverte, Campagne, MJ/groupe), libellés clairs | 168 clés, 9 pages, 49 Advanced | Profils automatiques, options de continuité, rp-locale | M–L / moyen | % d'utilisateurs qui n'ouvrent jamais Advanced |
| **Moyen terme** | **Fils ouverts actionnable** : liste unique, résolution, source, masquer, filtrer par personnage | Pas de liste unique ; résolution fragile | `open_threads`/`resolved_threads`, thread status, édition | M / moyen | Fils résolus ; rappel des promesses |
| **Moyen terme** | **Carnet de santé du chat** : fenêtres en échec, couverture, refus, souvenirs coupés, liens indécis, Entity-Lore en retard | Dégradations silencieuses | Diagnostics, Memory budget, Last retrieval | M / moyen | Temps de détection ; incidents résolus |
| **Moyen terme** | **Coût par réponse et budget de campagne** : USD quand connu, embeddings quand rapportés, alerte 80/100 %, mode économie | Factures et latence opaques | Model usage, dépenses, Estimate full read | M / moyen | Coût par 100 messages ; adoption |
| **Moyen terme** | **Auto-test de rappel** : 10 événements récents → recherche → verdict lisible ; amorce de 3 questions | Recall Lab trop technique | Recall Lab, résumés, preview | M / moyen | Premier run guidé ; chats avec baseline |
| **Pari** | **Souvenirs corrigés** : `updates` au rappel et chaîne avant → maintenant **faits le 20/12/2026** ; reste « corriger ce souvenir » sans suppression | Faits périmés/contradictoires | `updates`, `state_basis`, Chunk Visualizer, Recall Lab | L / élevé | Fausse supersession en baisse ; corrections |
| **Pari** | **Lentille de personnage** : ne montrer à un personnage que les événements dont l'audience l'inclut ; banc de fuites | Le narrateur voit tout ; secrets | `informed_characters`, présence, `state_basis`, audiences | L / élevé | Fuites mesurées vs baseline ; fausses alertes |
| **Pari** | **Continuité vérifiée** : contrôle local avant/après réponse (mort, propriété, secret, lieu) avec preuves | Incohérences ; F-AA | Core Facts, fils, audiences, indices d'état | L / élevé | Précision > 80 % sur set étiqueté |
| **Pari** | **Campagne partagée** : plusieurs chats/sessions liés, mémoire par personnage, collections de campagne | Campagnes multi-sessions ; MJ | Archives, collections, API publique | L / élevé | Adoption multi-chats ; rappel inter-sessions |

### 5.3 Les cinq à faire en premier

1. **« Premier souvenir » + mode simple** : sans premier succès, tout le reste est invisible. C'est le meilleur retour sur effort.
2. **« Où en étions-nous ? » + reçu de mémoire** : les deux rituels qui transforment les diagnostics en confiance.
3. **Souvenirs corrigés (`updates`)** : la lecture au rappel est faite (20/12/2026) ; restent l'UI de correction et la supersession bi-temporelle.
4. **Brief de session MJ + Écran du MJ** : la promesse « assistant de campagne » pour les MJ et les parties de groupe.
5. **Lentille de personnage + continuité vérifiée** : les paris les plus différenciants, à mesurer avant de promettre.

### 5.4 Ce qu'il ne faut pas ajouter

- Un tracker d'état interne (PV, inventaire, quêtes) : intégrer MVU via l'API, pas le recréer.
- Un résumé glissant unique ou une hiérarchie qui remplace les événements.
- Un graphe serveur complet / GraphRAG/PPR client sans banc.
- Un cache sémantique, un cross-encoder par défaut, HNSW en JS, WebGPU par défaut.
- Une décroissance qui supprime, une politique « uncapped », un secret garanti.
- Un nouveau réglage avancé avant d'avoir rendu les cinq gestes ci-dessus évidents.

---

## 6. Feuille de route 30 / 60 / 90 jours

| Période | Objectif | Livrables | Critère de sortie |
|---|---|---|---|
| **0–2 semaines** | Consolider et réparer | Snapshot (fait) ; protocole retrieval v3/v4/v5 (fait) ; micro-A/B extraction (fait) ; micro-test génération partiel (bloqué) ; reste deux copies + génération RP ; note de décision ; docs 1.7 | Un rapport A/B reproductible ; aucun réglage activé sans validation croisée |
| **2–6 semaines** | Rendre la valeur visible | « Premier souvenir » ; mode simple + 3 presets ; reçu de mémoire ; « Où en étions-nous ? » | Un nouvel utilisateur voit un souvenir revenir en <10 min ; le reçu est utilisé |
| **6–12 semaines** | Continuité et confiance | `updates` au rappel **fait le 20/12/2026** ; brief MJ ; écran « Qui sait quoi » ; carnet de santé ; coût par campagne | Fausse supersession en baisse ; brief utilisé ; incidents visibles |
| **3–6 mois** | Paris mesurés | Lentille de personnage ; continuité vérifiée ; campagne partagée ; banc RP public | Banc de fuites + set de continuité ; décisions documentées |

**Règle de décision.** Aucune fonctionnalité coûteuse ne passe par défaut avant d'avoir : (1) un banc étiqueté, (2) un A/B sur au moins deux chats, (3) une mesure de coût/latence, (4) une limite écrite. C'est déjà la philosophie du projet ; il faut l'appliquer aux ajouts récents.

---

## 7. Parcours de formation (résumé)

Le parcours complet, avec les 8 modules, les exercices pas à pas, le glossaire de 25 termes et le guide de diagnostic, est dans [parcours-ia-llm.md](parcours-ia-llm.md).

| Module | Idée clé | Ancrage VectTauri | Exercice |
|---|---|---|---|
| 1. LLM, jetons, contexte | Le modèle ne voit que le prompt ; pas de mémoire entre appels | Prompt d'extraction, `context-report.js`, Model usage | Lire le prompt ; calculer 3 octets/jeton |
| 2. Embeddings | Un vecteur représente le sens ; similarité ≠ vérité | `buildEmbedText`, Query Tester, cache d'embeddings | Trois requêtes : nom, paraphrase, hors sujet |
| 3. Hybride, BM25, RRF, re-rank | Le dense trouve le sens, BM25 les mots ; RRF fusionne des rangs | A1/A2/A3 (EventBase Standard = A1), `bm25-scorer.js`, `eventbase-retrieval.js` | Lire Last retrieval ; comparer deux scores |
| 4. Extraction structurée | JSON valide ≠ extraction vraie | Schéma 1.7, prompt, validateur, Database Browser | Rédiger deux événements ; comparer au stocké |
| 5. RAG et budgets | Le prompt est un document budgeté ; le milieu est moins lu | Profils, scène, Memory budget, Lost in the Middle | Relever les blocs et les dépassements |
| 6. Mémoire, agents, graphes | Quatre mémoires ; un graphe route, il ne remplace pas | Types of memory, StoryArc, Agent Mode, LoreBase | Classer cinq features ; lire un fil |
| 7. Évaluation | Mesurer, c'est comparer à un banc étiqueté | Recall Lab, métriques, A/B, runs v3/v4/v5 | Construire 8 questions ; lire un run réel ; lancer A/B |
| 8. Coûts, sécurité, architecture | Le coût dominant est l'extraction ; le modèle de menace est local | Model usage, Embedding calls & cache, API publique | Calculer un coût par 100 messages |

**Fil rouge proposé.** « Réduire Events per reply de 10 à 6 : combien d'octets pour combien de rappel ? » C'est une décision réelle, peu coûteuse, sans ré-extraction, qui fait manipuler extraction, embeddings, recherche, budget et mesure. Le protocole complet est dans le parcours.

**Les 8 mots à retenir.** Jeton/contexte, embedding, BM25, RRF, RAG, extraction, re-rank, frontière de connaissance. Si vous savez expliquer ces huit mots et les mesurer dans VectTauri, vous avez l'essentiel.

**Trois pièges.** Croire que le contexte long remplace la récupération ; croire que similarité = vérité ; optimiser plusieurs réglages à la fois sans banc étiqueté.

---

## 8. Limites de cette analyse

- **Runs réels et protocole retrieval** : 14 rapports + un protocole contrôlé 20 configurations × 3 jeux (Qdrant + qwen3-embedding-8b) ; le retrieval est validé et la dérive de A expliquée. Restent l'extraction, la génération, StoryArc/Agent Mode, le budget partagé finalisé et la fausse supersession. Les 14 rapports n'ont pas de snapshot, le format l'ajoute depuis le 20/12.
- **Pas d'entretiens utilisateurs** : les « jobs to be done » et les frictions sont inférés des docs, du code et de l'expérience de conception ; une étude de 5–10 joueurs/MJ serait utile.
- **Couverture** : le relevé du 20/12 (85,27/80,51/90,66/86,00) diffère légèrement du relevé épinglé du 18/12 (85,22/84,54/79,99/90,00) ; les tests de vérité documentaire imposent le second. Les deux sont datés.
- **Littérature** : 23 fiches vérifiées + 10 prépublications ; la plupart des prépublications 2026 ne sont pas évaluées par les pairs (statuts précisés dans la bibliographie) et les benchmarks QA ne se transfèrent pas au RP.
- **Périmètre** : l'audit porte sur le dépôt local ; il ne remplace pas un audit de sécurité, une étude de coût fournisseur ou une étude d'usage.
- **Aucun code produit n'a été modifié** ; les documents de formation et le journal des runs ont été ajoutés, la roadmap reçoit la synthèse décisionnelle, et `README.md`, `Doc/features/search.md`, `Doc/features/eventbase.md` et `Doc/features/recall-lab.md` ont été corrigés sur les écarts doc↔code et les runs réels.

---

## 9. Sources et fichiers

**Dans le dépôt**

- [README.md](../../README.md) — manuel produit, configuration RP, limites, API publique.
- [Doc/HISTORIQUE-ET-ROADMAP.md](../HISTORIQUE-ET-ROADMAP.md) — historique, bugs, mesures, backlog ; la synthèse décisionnelle de cette revue y est repliée au §7.
- [Doc/features/eventbase.md](../features/eventbase.md), [search.md](../features/search.md), [story-arc.md](../features/story-arc.md), [lorebase.md](../features/lorebase.md), [entity-lore.md](../features/entity-lore.md), [recall-lab.md](../features/recall-lab.md), [recent-memory.md](../features/recent-memory.md), [vectorizing.md](../features/vectorizing.md), [action-page-tools.md](../features/action-page-tools.md).
- [Doc/getting-started/types-of-memory.md](../getting-started/types-of-memory.md), [first-setup.md](../getting-started/first-setup.md).
- [src/index.js](../../src/index.js) — réglages par défaut ; [src/features/eventbase/eventbase-retrieval.js](../../src/features/eventbase/eventbase-retrieval.js) — recherche, re-rank, dédup ; [src/features/recall-lab/](../../src/features/recall-lab/) — banc.

**Dans ce dossier**

- [parcours-ia-llm.md](parcours-ia-llm.md) — 8 modules, 4 semaines, glossaire, diagnostic.
- [bibliographie-llm-rp.md](bibliographie-llm-rp.md) — 23 fiches + 10 prépublications 2026.
- [recall-lab-runs-2026-12-20.md](recall-lab-runs-2026-12-20.md) — 14 runs réels, 5 jeux, résultats par jeu et par type, limites de méthode, prochaines expériences.
- [recall-lab-protocol-2026-12-20.md](recall-lab-protocol-2026-12-20.md) — protocole contrôlé : validation du harnais, matrice v3/v4/v5, overrides reproductibles, ce qui reste (deux copies/génération).
- [recall-lab-protocol-results-2026-12-20.json](recall-lab-protocol-results-2026-12-20.json) — résultats bruts des 20 configurations × 3 jeux.
- [recall-lab-extraction-2026-12-20.md](recall-lab-extraction-2026-12-20.md) — micro-A/B d'extraction consciente : 13 fenêtres deepseek, 2 fenêtres GPT-6 Luna, skips/liens/coûts.
- [recall-lab-extraction-results-2026-12-20.json](recall-lab-extraction-results-2026-12-20.json) — résultats bruts de l'A/B d'extraction.
- [recall-lab-generation-2026-12-20.md](recall-lab-generation-2026-12-20.md) — micro-test de génération partiel : 2 questions, blocage du fournisseur, limites.
- [recall-lab-generation-results-2026-12-20.json](recall-lab-generation-results-2026-12-20.json) — résultats bruts du micro-test de génération.
- [recall-lab-gemma-2026-12-20.md](recall-lab-gemma-2026-12-20.md) — suivi Gemma 4 IT : 13 fenêtres d'extraction, 4 questions de génération, sans Glistening Gem/nokeep.
- [recall-lab-gemma-results-2026-12-20.json](recall-lab-gemma-results-2026-12-20.json) — résultats bruts du suivi Gemma.
- [recall-lab-thinking-2026-12-20.md](recall-lab-thinking-2026-12-20.md) — Muse Ember 1.1 et GLM 5.3 Flash, avec/sans thinking, sans Glistening Gem/nokeep.
- [recall-lab-thinking-results-2026-12-20.json](recall-lab-thinking-results-2026-12-20.json) — résultats bruts du test Muse/GLM.
- [recall-lab-deepseek-1214-2026-12-20.md](recall-lab-deepseek-1214-2026-12-20.md) — DeepSeek 1214 / 1214-uncensored, avec/sans thinking, sans Glistening Gem/nokeep.
- [recall-lab-deepseek-1214-results-2026-12-20.json](recall-lab-deepseek-1214-results-2026-12-20.json) — résultats bruts du test DeepSeek 1214.
- [recall-lab-known-2026-12-20.md](recall-lab-known-2026-12-20.md) — test synthétique `known` : le skip fonctionne sur 64–65 et 92–93.
- [recall-lab-known-results-2026-12-20.json](recall-lab-known-results-2026-12-20.json) — résultats bruts du test `known`.
- [recall-lab-rp-headless-2026-12-20.md](recall-lab-rp-headless-2026-12-20.md) — boucle RP headless A/B : 6 tours neufs, 0 `known`, 0 `updates`.
- [recall-lab-rp-headless-results-2026-12-20.json](recall-lab-rp-headless-results-2026-12-20.json) — résultats bruts de la boucle RP headless.
- [recall-lab-rp-long-2026-12-20.md](recall-lab-rp-long-2026-12-20.md) — boucle RP longue avec rappels volontaires : 15 tours, 1 `updates`, 0 `known`.
- [recall-lab-rp-long-results-2026-12-20.json](recall-lab-rp-long-results-2026-12-20.json) — résultats bruts de la boucle RP longue.

**Recherche**

- Les liens arXiv/DOI sont dans la [bibliographie](bibliographie-llm-rp.md). Les références les plus utiles pour commencer : Lewis et al. 2020, Liu et al. 2024, Park et al. 2023, Xu et al. 2025, Wu et al. 2025.

---

*Revue réalisée le 20 décembre 2026 sur le HEAD `9fac6e73`. Les chiffres, coûts et références sont datés : re-citez-les avec leur modèle, leur chat et leur date.*
