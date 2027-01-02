# 2. Concepts d'IA mis en œuvre

## 2.0 Comment lire ce chapitre

Ce chapitre explique chaque concept d'IA utilisé par VectTauri avec trois niveaux de lecture :

1. **l'idée** : que fait la technique, en langage ordinaire ;
2. **le rôle dans VectTauri** : à quel moment elle intervient et pour quel résultat ;
3. **la réalité du code** : où elle est implémentée et avec quelles limites.

Les concepts sont présentés dans l'ordre où ils participent à la boucle de mémoire : comprendre le problème (2.1), transformer le texte en représentations (2.2), les stocker et les chercher (2.3 à 2.6), extraire de la mémoire avec un LLM (2.7), piloter la sélection et la rédaction (2.8 à 2.9), puis mesurer et exploiter le système (2.10 à 2.12). Le tableau de synthèse final (2.14) relie chaque concept à ses fichiers.

> **À retenir d'emblée.** VectTauri ne réentraîne aucun modèle. Son intelligence vient de **l'assemblage** de modèles existants (embeddings, LLM, modèle de décision Jev) et d'algorithmes de recherche, de filtrage, de classement et de contrôle. La qualité du résultat dépend donc autant des modèles choisis que de la qualité de l'extraction, des budgets, des seuils et des mécanismes de repli.

---

## 2.1 Le problème : donner une mémoire longue à un modèle

Un modèle de langage ne « se souvient » pas d'une conversation passée. Il reçoit un prompt à chaque appel : instructions, personnage, lorebook, historique récent, éventuellement un résumé. Au-delà d'une certaine longueur, l'historique est tronqué ou résumé ; les détails anciens disparaissent. Augmenter la fenêtre de contexte repousse la limite, mais ne garantit ni la qualité d'attention sur des milliers de messages, ni la présence des bons détails dans les milliards de tokens disponibles, ni un coût acceptable.

Deux familles de solutions existent :

- **énumérer le texte** : résumer au fil de l'eau, ou stocker les messages bruts et les rechercher ;
- **structurer la mémoire** : transformer le chat en fiches réutilisables, puis retrouver les fiches utiles au bon moment.

VectTauri choisit la seconde voie. Il lit le chat par fenêtres avec un LLM, en extrait des **événements** structurés, les stocke dans une base vectorielle et, avant chaque réponse, **récupère** les événements pertinents pour les **injecter** dans le prompt. C'est une variante de **RAG** (*Retrieval-Augmented Generation*, génération augmentée par la recherche), avec une différence importante : le corpus n'est pas un document statique, il est **écrit en continu à partir de la conversation**.

La boucle possède deux versants :

| Versant | Question | Traitements principaux |
|---|---|---|
| **Écriture** (mémoire) | Que faut-il retenir ? | Fenêtrage, prompt d'extraction, appel LLM, validation, embeddings, stockage, mise à jour |
| **Lecture** (rappel) | Que faut-il montrer au modèle maintenant ? | Requête, embedding, recherche vectorielle et lexicale, fusion, reclassement, filtrage, formatage, budget, injection |

Le générateur n'est jamais modifié : il reçoit simplement un prompt enrichi. C'est ce qui rend la mémoire compatible avec de nombreux modèles et fournisseurs.

### 2.1.1 Le RAG dans VectTauri

Le point d'entrée de la lecture est l'intercepteur de génération déclaré par le manifeste (`manifest.json`) et enregistré dans `src/index.js:574-616`. Avant la réponse :

1. les blocs de mémoire du tour précédent sont effacés ; c'est indispensable car le générateur d'hôte conserve les prompts d'extension jusqu'à ce qu'ils soient réécrits (`src/features/eventbase/eventbase-reply.js:112-127`) ;
2. le texte de requête est construit à partir des **derniers messages non système** (réglage `query`, deux par défaut), dans l'ordre inverse, après substitution des macros et nettoyage (`src/features/eventbase/eventbase-reply.js:44-51`) ;
3. la collection active du chat est identifiée ; sans collection utilisable, aucun événement n'est lu ;
4. la recherche EventBase s'exécute, éventuellement routée vers StoryArc ou complétée par Agent Mode ;
5. le choix LoreBase est lancé en parallèle de la recherche ; après celle-ci (et l'attente éventuelle de l'auto-sync avant réponse), le Summarizer, Core Facts et Story State sont lus ; le ghosting s'applique ensuite et les citations exactes sont cherchées après le choix LoreBase (ordre exact en 06 §6.3) ;
6. les résultats sont formatés et placés dans des emplacements de prompt dédiés, avec des balises distinctes (`EVENTBASE_PROMPT_TAG`, `SUMMARIZER_PROMPT_TAG`, `CORE_FACTS_PROMPT_TAG`, `STORY_STATE_PROMPT_TAG`, `EXACT_QUOTES_PROMPT_TAG` dans `src/shared/constants.js:17-32`).

Tous les blocs ne relèvent pas du RAG :

- **EventBase** et **Core Facts** sont des mémoires retrouvées ;
- **Summarizer Injection** est un rappel déterministe des derniers événements, sans recherche ;
- **Story State** est une synthèse de la situation présente ;
- **LoreBase** sélectionne des entrées de lorebook, avec ou sans similarité vectorielle selon le mode ;
- **Exact Quotes** fait de la recherche lexicale et parfois vectorielle dans les messages anciens, sans LLM ;
- **Ghosting** retire des messages du prompt pour économiser des tokens ; ce n'est pas une synthèse.

> **Conséquence pratique.** La qualité de la réponse dépend d'un **ordre de priorité** entre ces blocs. VectTauri consacre une partie importante du code à des budgets, des plafonds et des règles de protection (section 7) parce que ces blocs se disputent la même fenêtre de contexte.

### 2.1.2 Pourquoi ne pas fine-tuner le modèle ?

VectTauri ne modifie pas les poids des modèles. Il n'embarque pas de modèle de langage : il appelle un fournisseur configuré par l'utilisateur (profil de connexion de l'hôte, OpenRouter, vLLM, etc.) et des modèles d'embeddings (locaux ou distants). Aucun pipeline d'entraînement, de fine-tuning ou de distillation n'apparaît dans les dépendances ni dans les modules source.

Ce choix a des avantages : indépendance vis-à-vis du modèle, possibilité de changer de fournisseur, coût d'entrée faible, mémoire modifiable et inspectable. Il a des limites : le modèle n'apprend pas durablement les habitudes de la table, les erreurs d'extraction se répercutent dans le stockage, et la qualité dépend fortement du modèle et du prompt choisis. C'est pourquoi VectTauri expose autant de réglages de modèle et de budget.

---

## 2.2 Les embeddings : transformer un texte en vecteur

### L'idée

Un **modèle d'embedding** prend un texte et produit un vecteur de nombres réels, par exemple 1 024 dimensions. Des textes de sens proche ont des vecteurs proches dans cet espace. On peut alors mesurer une proximité mathématique, généralement la **similarité cosinus** :

\[
\cos(u,v) = \frac{u \cdot v}{\lVert u \rVert \, \lVert v \rVert}
\]

Un score proche de 1 signale des directions proches ; un score proche de 0, une absence de relation ; un score négatif, des directions opposées. Le vecteur ne contient pas le texte : c'est une signature numérique apprise par le modèle d'embedding.

### Dans VectTauri

VectTauri gère plusieurs fournisseurs d'embeddings (`src/features/embedding/providers.js:31-116`) :

- **local dans l'hôte** : Transformers/SillyTavern, souvent sans clé ;
- **serveur local** : Ollama, vLLM, llama.cpp, KoboldCPP ;
- **API distantes** : OpenRouter, compatible OpenAI (« Custom »), Electron Hub conservé pour compatibilité ;
- **profils de connexion** de l'hôte, qui portent URL, modèle et clé.

Chaque fournisseur a une limite de longueur différente. Un texte trop long est découpé en **pièces de recherche** (`src/features/embedding/search-pieces.js`) ; le nombre de pièces est plafonné par `eventbase_max_search_pieces` (4 par défaut, `src/index.js:390`). Les fournisseurs et modèles portent des identités distinctes : changer de modèle change l'espace vectoriel, donc rend les anciens vecteurs incomparables. Le code ne valide pas la dimension avant l'envoi sur la voie plugin : Qdrant refuse et l'erreur est traduite (`src/features/vector-backend/qdrant.js:71-102`) ; le transport intégré, lui, compare avant d'écrire la dimension de la collection et l'homogénéité du lot (`src/features/vector-backend/builtin-qdrant.js:537-556, 855-867`).

Les vecteurs sont utilisés dans plusieurs rôles :

1. **événements** : le texte d'un événement est vectorisé pour la recherche sémantique ;
2. **requête** : le message de l'utilisateur (ou les fragments de recherche) est vectorisé avec le même modèle ;
3. **lore** : les entrées de lorebook sélectionnées ont des vecteurs pour la recherche qui précède Jev au-delà de 100 entrées (`Doc/features/lorebase.md`) ;
4. **citations par formulation proche** : quand les mots exacts du joueur sont introuvables, `Exact Quotes` compare jusqu'à 30 expressions anciennes partageant un mot avec l'expression du joueur, dans une seule requête d'embeddings, et retient la plus proche si son cosinus atteint le seuil `eventbase_quote_similarity` (0,8 par défaut) (`src/features/eventbase/exact-quotes.js:84-100` ; `src/features/eventbase/exact-quotes-core.js:32,355` ; `src/index.js:402`). C'est un usage d'embedding hors de la recherche documentaire classique.

### Ce que l'embedding ne fait pas

Un embedding ne vérifie pas un fait, ne raisonne pas et ne suit pas une consigne. Deux textes peuvent être proches parce qu'ils parlent du même sujet sans que l'événement soit le bon. Inversement, une formulation très différente peut être sémantiquement proche. La similarité est donc un **signal de candidature**, pas une preuve de pertinence. C'est pourquoi VectTauri combine plusieurs signaux et un reclassement.

---

## 2.3 Recherche vectorielle et stockage Qdrant

### L'idée

Un moteur de recherche vectorielle stocke des vecteurs et des métadonnées, puis renvoie les *k* vecteurs les plus proches d'une requête. À grande échelle, il utilise un index **approximatif** (ANN, *Approximate Nearest Neighbors*) pour éviter de comparer la requête à tous les vecteurs. Un index ANN accélère la recherche au prix d'un petit risque de manquer un voisin exact.

VectTauri ne fabrique pas cet index. Il s'appuie sur :

- **Standard** : le stockage vectoriel de l'hôte (Vectra/SillyTavern) via un adaptateur (`src/features/vector-backend/standard.js`) ;
- **Qdrant** : une base vectorielle dédiée, atteinte directement par l'API REST depuis le WebView ou via le shim Similharity (`src/features/vector-backend/qdrant.js`, `builtin-qdrant.js`) ;
- **Similharity** : un contrat HTTP local `/api/plugins/similharity/*` reproduit dans le WebView.

Qdrant crée des collections avec une distance **cosinus** et la dimension du modèle d'embedding (`src/features/vector-backend/builtin-qdrant.js:555`). Le code n'expose pas les paramètres fins de l'index (type HNSW, `m`, `ef_construct`) : il laisse Qdrant appliquer ses valeurs par défaut. Les **métadonnées** (type d'événement, importance, personnage, position dans le chat, etc.) sont stockées avec le vecteur ; elles servent aux filtres et au reclassement.

Le projet distingue trois chemins de recherche, notés A1, A2 et A3 :

| Chemin | Backend | Ce qui est envoyé au moteur | Ce qui est calculé localement |
|---|---|---|---|
| **A1** | Standard | Vecteurs des meilleurs candidats | BM25 sur les candidats, puis re-rank |
| **A2** | Standard | Vecteurs des meilleurs candidats | Recherche lexicale et fusion hybride client, puis re-rank |
| **A3** | Qdrant | Vecteur dense + vecteur sparse BM25, filtres | Fusion native Qdrant, puis re-rank JS (ou natif optionnel) |

### Les trois questions à se poser sur une recherche vectorielle

1. **Quel modèle a produit le vecteur ?** Un vecteur de 1 024 dimensions d'un modèle n'est pas comparable à celui d'un autre modèle, même à dimension égale. VectTauri marque les collections et vérifie la cohérence de dimension.
2. **Quels filtres sont appliqués ?** Une collection peut être verrouillée sur un chat, limitée à un compte, ou contenir des archives. Le filtrage intervient avant ou pendant la recherche.
3. **Quel est le *top-k* et son sur-échantillonnage ?** Demander 10 résultats ne signifie pas que 10 candidats ont été examinés : les chemins hybrides lisent un ensemble plus large, puis réordonnent.

---

## 2.4 BM25 : retrouver les mots exacts

### L'idée

La recherche vectorielle est bonne pour le sens, moins fiable pour un nom rare, un chiffre ou une formulation exacte. **BM25** (*Best Matching 25*) est une famille de fonctions de classement lexical issues de la recherche d'information. Elle note un document en fonction :

- de la **fréquence des termes** de la requête dans le document, avec saturation : répéter un mot 20 fois n'apporte pas 20 fois plus ;
- de la **rareté** du terme dans le corpus (IDF) : un mot présent partout discrime moins qu'un nom rare ;
- de la **longueur** du document, normalisée par `b` : sans cela, les longs textes seraient favorisés ;
- du paramètre `k1`, qui contrôle la vitesse de saturation.

L'implémentation de VectTauri est une variante **BM25+ enrichie**, documentée dans `src/features/keyword-search/bm25-scorer.js:1-14` :

- fréquence de terme sous-linéaire `log(1 + tf)` ;
- lissage IDF de type BM25+ (`delta = 0,5`) ;
- bonus de couverture proportionnel à la part des termes de la requête présents, jusqu'à +10 % (`src/features/keyword-search/bm25-scorer.js:717-722`) ;
- boost de champs optionnel (titre et tags ×4) ;
- racinisation (stemming) et filtrage de mots vides ;
- tokenisation adaptée au chinois, au japonais et au coréen, avec modes `intl`, `jieba`, `jieba_tw` et segments CJK.

Les valeurs par défaut sont `k1 = 1,5`, `b = 0,75`, `delta = 0,5`. La requête est construite par `src/features/keyword-search/query-keyword-extractor.js` à partir du dernier message utilisateur et de ses mots-clés.

### Pourquoi deux signaux plutôt qu'un

| Requête | Signal vectoriel | Signal BM25 |
|---|---|---|
| « J'ai faim » → « allons déjeuner » | Fort | Faible (aucun mot commun) |
| « Astarion » | Moyen | Très fort si le nom est rare |
| « 2 000 pièces d'or » | Incertain | Fort sur le chiffre |
| « le garde de la porte » | Bon sur le sens général | Bon sur les mots exacts |

Aucun des deux signaux n'est suffisant. VectTauri les combine.

### Où le corpus importe

Sur les chemins A1 et A2, BM25 ne voit que les **candidats vectoriels** ; sur Qdrant, le vecteur *sparse* est indexé sur toute la collection. La différence est majeure : un mot rare enfoui dans un événement que la recherche vectorielle n'a pas remonté peut être trouvé sur Qdrant, mais pas sur Standard. Le réglage `bm25_use_corpus_idf` permet de calculer l'IDF sur tout le corpus plutôt que sur les seuls candidats, mais **cela ne change pas l'ensemble des candidats** : c'est un gain de qualité de classement, pas un gain de rappel. Le README le dit explicitement ; le code le confirme dans `Doc/technical/hybrid-backend-comparison.md` et `src/features/vector-backend/hybrid-search.js`.

---

## 2.5 Recherche hybride et fusion RRF

### L'idée

Une recherche hybride produit deux listes classées — une liste vectorielle et une liste lexicale — puis les fusionne. La méthode la plus courante est **RRF** (*Reciprocal Rank Fusion*) :

\[
\mathrm{RRF}(d) = \sum_{r \in R} \frac{1}{k + \mathrm{rank}_r(d)}
\]

où `rank_r(d)` est le rang du document `d` dans la liste `r`, et `k` une constante qui amortit l'effet des premiers rangs. RRF ne compare pas les scores bruts, hétérogènes d'un moteur à l'autre ; elle compare les **rangs**. Un document bien classé dans les deux listes monte mécaniquement.

### Implémentation dans VectTauri

- **Standard** : fusion côté navigateur (`src/features/vector-backend/hybrid-search.js:278-370`), avec un `k` par défaut de **60** (`DEFAULT_RRF_K`, ligne 28) et un mécanisme de bonus lorsqu'un résultat est présent dans les deux signaux (`dualSignalBonus`). Une fusion pondérée (`weighted`) existe aussi.
- **Qdrant** : le moteur fait la fusion native (`RRF_QUERY = { fusion: 'rrf' }`, `src/features/vector-backend/builtin-qdrant.js:131-133`) à partir de deux recherches préalables, dense et sparse. Dans le transport intégré, un commentaire du code indique que la constante RRF reste celle de Qdrant (**2**), différente du `k = 60` local ; la voie plugin transmet en revanche `rrfK` et laisse le serveur décider (`src/features/vector-backend/qdrant.js:1222-1226`).
- **Conséquence** : les scores RRF locaux et natifs ne sont pas directement comparables. C'est une raison du réglage prudent de `Re-rank in Qdrant` (désactivé par défaut) : la formule native n'a pas les mêmes poids que le re-rank JS.

### Le vecteur sparse

À partir de Qdrant, chaque événement possède aussi un **vecteur sparse** : une représentation creuse (la plupart des dimensions valent zéro) encodant les termes et leur poids BM25. Le schéma Qdrant le nomme `text_sparse` et utilise un modificateur `idf` (`src/features/vector-backend/builtin-qdrant.js:547-556`). Ce vecteur permet une recherche lexicale native sur toute la collection. Les collections créées avant l'ajout de ce vecteur doivent être recréées ; le code refuse l'écriture avec un message explicite plutôt que de corrompre l'index.

---

## 2.6 Le reclassement : une formule, pas un modèle neural

### L'idée

Un **reranker** est un composant qui reclasse les candidats d'une première recherche. Dans les architectures RAG classiques, il s'agit souvent d'un **cross-encoder** neuronal qui note conjointement la requête et le document. VectTauri **n'utilise pas de cross-encoder neural** : son re-rank par défaut est une **formule pondérée déterministe**, calculée localement.

### La formule

Les poids par défaut (`src/features/eventbase/eventbase-retrieval.js:44-49`) sont :

| Composante | Poids par défaut | Ce qu'elle mesure |
|---|---:|---|
| Similarité cosinus | 0,55 | Proximité sémantique du vecteur |
| Importance | 0,20 | Note 1–10 attribuée par le modèle à l'extraction |
| Persistance | 0,15 | `should_persist` : l'événement a une importance durable |
| Récence | 0,10 | Décroissance exponentielle depuis la fin de la fenêtre source |

Les poids sont normalisés pour que leur somme fasse 1 (`_normalizeWeights`, lignes 137-146). La récence vaut :

\[
\mathrm{recency} = 0{,}5^{\frac{\max(0, age)}{halfLife}},\quad halfLife = \max(40,\, 0{,}2 \times longueurDuChat)
\]

Ce choix est pédagogiquement important : dans un chat de 2 000 messages, la demi-vie est de 400 messages, ce qui laisse une chance aux événements fondateurs ; dans un chat court, elle plancher à 40 messages (`_recencyBonus`, lignes 121-133).

À cela s'ajoutent :

- un **bonus d'ancre** (0,20 par défaut) lorsque les mots-clés de l'événement apparaissent dans le dernier message (`_anchorBoostFor`, lignes 169-173), borné à 0,5 par `_resolveAnchorBoostAmount` (lignes 152-155) ;
- un **bonus de duo** dans les scènes en tête-à-tête, via le budget de scène (`scene-budget`) ;
- une **décote d'âge** pour les souvenirs lointains, modestes et peu pertinents (`memoryDiscount`, `src/features/eventbase/memory-tiers.js:34-42`) ;
- une **diversification par type** : quand un type d'événement a déjà pris des places, les candidats suivants du même type voient leur score diminuer (`pickVariedEvents`, `src/features/eventbase/event-variety-core.js:35-63`). Ce mécanisme n'est pas de la MMR (Maximum Marginal Relevance) ; c'est une simple pénalité par type.

Le re-rank natif de Qdrant (formule `formula` nécessitant Qdrant ≥ 1.13) est une option, désactivée par défaut. Il peut accélérer et déporter le calcul côté serveur, mais le code et la documentation signifient explicitement qu'il ne classe pas comme le JS à poids égaux (`src/features/vector-backend/builtin-qdrant.js:1469-1481` ; `Doc/technical/hybrid-backend-comparison.md:151-153`). Le chemin JS reste la référence.

### Déduplication et variété

Avant/après le re-rank, VectTauri élimine les doublons :

- **par identité** (même événement, même hash) ;
- **par contenu** : recouvrement de personnages (Jaccard), écart entre fenêtres et, en option, similarité cosinus des vecteurs stockés (`_characterOverlap` et `isDuplicateEvent` dans `eventbase-retrieval.js`) ;
- **par visibilité** : un événement déjà couvert par les messages présents dans le contexte est filtré si l'option de déduplication contextuelle est active.

L'idée est d'éviter de payer des tokens pour répéter ce que le modèle voit déjà, tout en conservant les nuances (un second événement promesse n'annule pas la première promesse : le code ne fusionne que les copies verbatim non critiques, `consolidateMemories` dans `memory-tiers.js:65-78`).

### Ce que « re-rank » veut dire ici

Dans VectTauri, « re-rank » couvre trois réalités distinctes :

1. le classement final par la formule pondérée (cas par défaut) ;
2. le classement natif par la formule Qdrant (`Re-rank in Qdrant`, optionnel) ;
3. le reclassement lexical BM25 des candidats (A1), ou la fusion hybride (A2/A3).

Il ne faut donc pas lire « re-rank » comme « second passage par un modèle de langage » : **aucun appel LLM n'est fait pour reclasser** dans le chemin ordinaire. Les appels LLM de sélection concernent LoreBase, Entity-Lore, Living Lore et StoryArc, pas le re-rank EventBase.

---

## 2.7 Extraction structurée par LLM : fabriquer des événements

### L'idée

L'**extraction d'information** consiste à transformer un texte non structuré en champs structurés. Ici, un LLM lit une fenêtre de messages et répond avec zéro, un ou plusieurs **événements** au format JSON. Chaque événement est une unité de mémoire : type, importance, résumé, date, cause, résultat, personnages, lieux, objets, concepts, mots-clés, fils ouverts, etc.

Le schéma courant est le **1.7** (`EVENTBASE_SCHEMA_VERSION = 1.7`, `src/features/eventbase/eventbase-schema.js:60`). Le vocabulaire des types est contrôlé (18 valeurs, dont `combat`, `revelation`, `promise_or_oath`, `betrayal`, `death`, etc., lignes 27-46). Les champs optionnels ont été ajoutés progressivement :

- 1.4 : `sub_tags` et retrait de `factions` (`eventbase-schema.js:48-54`) ; `concepts` est présenté par le README comme ajouté en 1.4 (`README.md:73`) ;
- 1.5 : `informed_characters`, `resolved_threads` ;
- 1.6 : `state_basis` (`observed`, `belief`, `report`) ;
- 1.7 : `updates`, l'identifiant d'un événement stocké que le nouvel événement modifie.

### Pourquoi des événements et pas des résumés

Un résumé unique par réponse mélange les actions importantes et le bruit, et perd la structure (qui, où, quoi, cause, conséquence). Un événement atomique permet :

- de trouver une scène par ses personnages, un lieu ou un objet ;
- d'écarter les scènes sans importance ;
- d'injecter seulement l'événement utile, avec ses champs ;
- de comparer un événement à un autre pour détecter une information périmée ;
- de garder la trace de la fenêtre d'origine.

Le prompt intégré demande au modèle de **ne rien inventer**, de ne créer un événement que si la scène en contient un, et de laisser `concepts`, `sub_tags`, etc. selon les options actives. Le prompt est localisé en plusieurs langues (`src/features/eventbase/prompts-i18n.js`) et peut être remplacé par un prompt personnalisé. Les réglages par défaut sont une température de 0,2, un maximum de 2 048 tokens de sortie et 3 événements par fenêtre (`src/index.js:329-386`).

### Le format de sortie et sa validation

L'extraction n'utilise pas systématiquement le mode JSON natif des fournisseurs. Le code de l'extracteur indique pourquoi : demander `response_format=json_object` forcerait un objet alors qu'une réponse valide peut être un **tableau**, et certains fournisseurs ne transmettent pas ce paramètre (`src/features/eventbase/eventbase-extractor.js:172-176`). Le prompt demande donc un JSON, et un parseur tolérant extrait les objets ; les champs sont ensuite normalisés et validés (liste de types autorisée, importance bornée, chaînes nettoyées, dates parsées, champs optionnels acceptés sous conditions). Un JSON illisible ou tronqué est traité comme un échec de fenêtre, avec reprise possible.

Agent Mode et certains autres appels demandent en revanche explicitement `responseFormat: { type: 'json_object' }` (`src/features/eventbase/agentic-retrieval.js:910`) ; la stratégie dépend donc du consommateur.

### L'extraction consciente de la mémoire

Quand l'option est active, le prompt d'extraction reçoit aussi une courte liste `M1…M6` d'événements déjà stockés : les plus récents et les plus proches. Le modèle peut alors :

- **sauter** un événement déjà connu par `{"known": "M1"}` ;
- **lier** un nouvel événement à un ancien par `"updates": "M1"`.

Ce mécanisme ne supprime rien : les liens servent au rappel, où le remplaçant est tiré à côté de l'ancien, marqué `superseded_by`. Il transforme une extraction « en aveugle » en extraction **consciente de l'historique**. C'est aussi une source de risque : un modèle peut mal identifier un doublon ou un lien ; les tests et les messages de la console sont donc importants.

Le coût doit être décrit avec précision : la mémoire consciente n'ajoute **aucun appel LLM d'extraction supplémentaire**, mais elle n'est pas gratuite. Avant chaque fenêtre, `readMemoryNeighbors` lit les événements récents par position et lance une recherche de similarité sur les messages de la fenêtre, avec un embedding de requête par pièce de recherche et un délai total de 3 secondes (`src/features/eventbase/eventbase-memory-neighbors.js:18-20, 56-70, 91-119`). Selon les fournisseurs, cela ajoute des appels d'embedding et des lectures de stockage. La formulation « aucun appel modèle en plus » du README est donc à comprendre comme « aucun appel LLM d'extraction en plus » ; elle masque le coût d'embedding. La section 5 détaille ce point.

### Ce que le LLM apporte et ce qu'il n'apporte pas

Le LLM apporte la **compréhension du langage** : reconnaître un événement implicite, distinguer un fait d'une croyance, résumer sans perdre l'essentiel. Il n'apporte pas de garantie de vérité : il peut fusionner deux événements, inventer une cause ou mal résoudre un alias. D'où les garde-fous : schéma contrôlé, validation, valeurs par défaut, `state_basis`, conservation de l'ancien événement, possibilité d'éditer/supprimer, et messages d'avertissement. Le système est conçu pour **une mémoire révisable**, pas pour une base de vérité infaillible.

---

## 2.8 Résumer, sélectionner, réécrire, retirer : ne pas confondre

Le mot « mémoire » recouvre plusieurs opérations. VectTauri emploie plusieurs techniques qu'il faut distinguer pour comprendre coûts et risques.

| Opération | Qui agit ? | Ce qui est produit | LLM ? | Où ? |
|---|---|---|---|---|
| **Extraction** | LLM | Événements structurés | Oui | EventBase |
| **Rappel sémantique** | Recherche + re-rank | Sélection d'événements | Non (sauf Agent Mode/StoryArc) | EventBase retrieval |
| **Summarizer Injection** | Code | Les N derniers événements, sans recherche | Non | AutoSync |
| **Story State** | LLM | Note courte sur la situation présente | Oui | VectTauri |
| **LoreBase** | Jev ou LLM | Entrées de lorebook à envoyer | Oui | LoreBase |
| **Entity-Lore** | LLM | Fiches de personnages | Oui | Entity-Lore |
| **Living Lore** | Jev + LLM | Corrections ciblées d'entrées existantes | Oui | Living Lore |
| **Ghosting** | Code | Retrait des messages déjà lus du prompt | Non | AutoSync/EventBase |
| **StoryArc** | LLM | Liens entre événements, fil narratif, routage | Oui | StoryArc |

### Summarizer Injection n'est pas un résumé

Malgré son nom, **Summarizer Injection** n'appelle aucun modèle pour résumer : elle injecte les **N derniers événements** (15 par défaut) tels quels, dans l'ordre chronologique, indépendamment de la recherche sémantique (`src/features/eventbase/summarizer-injection.js:1-13`). C'est une mémoire récente déterministe. Le nom vient de l'histoire du projet.

En revanche, **Ghosting** retire du prompt les messages anciens qu'EventBase a déjà lus ; les événements extraits sont censés les remplacer. Le chat lui-même n'est jamais modifié. Si les événements sont pauvres, le retrait peut appauvrir le contexte : c'est pourquoi l'option est désactivée par défaut et exige Summarizer Injection (`src/features/eventbase/summarizer-injection.js:149-154`).

### Story State est une synthèse de la situation présente

**Story State** est une note courte (2 000 caractères par défaut) qui décrit où et quand on est, qui est présent, les objectifs et les fils ouverts. Elle est mise à jour par le modèle d'EventBase tous les N runs, ou à la demande, et injectée à chaque réponse (`src/features/vecttauri/story-state.js`, `story-state-prompts.js:75`). C'est une **synthèse temporelle** : elle ne remplace pas les événements passés, elle donne un instantané du présent. Elle est désactivée par défaut, peut être verrouillée, et dispose d'une annulation et d'un retour arrière.

### LoreBase choisit ; Entity-Lore et Living Lore écrivent

- **LoreBase** ne réécrit pas les entrées : il choisit celles à envoyer. Selon le mode, le choix est fait par **Jev** (modèle de décision), par le modèle LoreBase en **High Accuracy**, ou par Jev en deux passes (Accurate and Fast). Le modèle LoreBase sert aussi, séparément, à générer les **clés et descriptions** d'une entrée (une fois).
- **Jev** est un modèle de décision : on lui pose des questions fermées (« la prochaine réponse a-t-elle besoin de cette entrée ? ») et il renvoie une probabilité de « oui » par question. Les entrées au-dessus de **0,25** sont retenues, puis le budget de lore tranche (`src/features/lorebase/lorebase-jev-core.js:1-18`, 84-118). Ce n'est pas un modèle génératif généraliste ; c'est un classifieur binaire appliqué à chaque entrée.
- **Entity-Lore** rédige des fiches de personnages à partir des événements, avec un contrôle préalable des noms (`Doc/features/entity-lore.md`).
- **Living Lore** compare une entrée existante aux nouveaux événements et produit des **édits ciblés** (`find`/`replace`) ; il ne réécrit pas tout le texte. Les faits incertains, les rumeurs et les détails éphémères doivent être écartés (`src/features/living-lore/living-lore-prompts.js:10-35`).

### Pourquoi cette distinction est essentielle

Chaque opération a un coût et un risque différents :

- une **extraction** ajoute de la mémoire ; une **sélection** n'ajoute rien mais coûte un appel et peut omettre ;
- une **réécriture** modifie durablement une entrée ; elle demande des mécanismes de preuve, de verrouillage, d'annulation et de retour arrière ;
- un **retrait** (ghosting) économise des tokens mais peut supprimer un contexte dont le modèle avait besoin ;
- une **synthèse** (Story State) peut dériver si elle est mise à jour sur des événements erronés ; d'où les empreintes de messages et le contrôle de compatibilité.

---

## 2.9 Agent Mode et StoryArc : planifier la recherche

### Agent Mode : un planificateur, pas un agent autonome

Agent Mode ajoute un **appel LLM de planification** avant la recherche ordinaire (`src/features/eventbase/agentic-retrieval.js:10-23`). Le planificateur lit les derniers tours du chat et écrit de 1 à 6 requêtes complémentaires (cause, conséquence, personnes, lieux). Ces requêtes sont envoyées en parallèle, chacune avec son embedding et ses recherches ; les résultats ajoutent **jusqu'à 5 événements** à ceux de la recherche de base. Le plancher est la recherche ordinaire : en cas d'échec, de délai dépassé ou de sortie invalide, le tour continue avec elle seule (`agentic-retrieval.js:397-445`).

C'est une forme simple de **planification de requêtes** et de **fan-out**. Ce n'est pas un agent au sens d'une boucle autonome : il n'y a ni itération plan→observation→replan, ni choix d'outils multiples. Un seul appel de planification, puis des recherches parallèles. Agent Mode exige Qdrant et ne s'exécute pas quand StoryArc est actif.

### StoryArc : router, lier, remonter le fil

StoryArc répond aux questions sur le passé. Il comporte plusieurs usages de LLM :

- un **routeur** détermine si le message est une question sur l'histoire passée, une question sur le passé récent ou un tour ordinaire ; il choisit un « shape » (question sur un événement, sur une personne, première/dernière fois, etc.) ;
- un **modèle de liens** relie les événements entre eux (causes, suites, fils) et peut découper un bloc trop long ;
- le **fil narratif** est ensuite parcouru chronologiquement pour constituer un bloc d'événements, plutôt qu'une simple recherche par similarité.

L'ordre est décrit par `STORY_ROUTE_RULE` (`src/features/eventbase/story-arc-core.js:83-100`) et le routeur par `STORY_ROUTER_PROMPT` (ligne 172). Le routeur peut aussi échouer ou renvoyer un « shape » inconnu : dans ce cas, le tour revient à la recherche ordinaire (`router-unusable`). StoryArc nécessite Qdrant ; les liens et le routage sont des appels LLM payants, distincts de ceux de l'extraction.

### Le mot « agent »

Le manifeste de l'extension et l'interface emploient « Agent Mode » et « Agent TauriTavern » (pour les outils mémoire exposés à l'agent natif de l'hôte). Ce sont deux notions différentes :

- **Agent Mode** (VectTauri) : un planificateur de requêtes, intégré au rappel EventBase ;
- **outils agent** : deux fonctions en lecture seule (`search_memory`, `where_were_we`) que l'agent natif de TauriTavern peut appeler ; elles n'écrivent rien et ne font pas de planification autonome.

Aucun des deux n'est un système multi-agents autonome. Le terme « agent » désigne ici une **capacité planifiée** ou une **interface d'outils**, pas un LLM qui décide seul d'enchaîner des actions.

---

## 2.10 Évaluer : métriques de rappel et juge LLM

### Recall Lab : mesurer la récupération

**Recall Lab** est un banc d'essai local : l'utilisateur fournit des questions et les identifiants d'événements attendus, puis la récupération EventBase d'une réponse est exécutée en mode simulation, sans injection dans le prompt et sans écriture (`Doc/features/recall-lab.md`). Elle n'applique ni profil de mémoire, ni budget de scène, ni finalize partagé, ni bonus de paire — voir 06 §6.19. Il calcule notamment :

- **Recall@K** : part des événements attendus présents dans les K premiers résultats injectés ;
- **MRR** : inverse du rang du premier événement attendu ;
- **nDCG@K** : qualité de l'ordre des résultats attendus ;
- **contamination** : événements interdits injectés ;
- **fausse supersession** : événements périmés injectés sans leur remplaçant ;
- **bytes** : taille du bloc, pour mesurer le coût en contexte.

Le principe est celui d'un **test de récupération** : on vérifie que le bon souvenir est là et bien placé, indépendamment de la qualité littéraire de la réponse générée. Le labo n'appelle pas de LLM pour extraire ni pour juger ; en revanche, les embeddings des questions peuvent être facturés. Les runs historiques (19-20/12/2026) sont documentés dans `Doc/formation/` ; ils ne mesurent ni l'extraction ni la génération, et la ligne de base A n'était pas constante entre les runs. Le rapport ne les reproduit pas.

### Le juge LLM du banc LoreBase

Le **banc LoreBase** (LoreBase bench) demande à un **juge LLM** de relire une scène et les entrées candidates, puis de dire pour chacune si la prochaine réponse en avait besoin. Les verdicts sont des **propositions** que l'utilisateur vérifie ; le juge n'écrit rien dans le lorebook (`src/features/lorebase/lorebase-bench-judge-core.js:1-33`). Les métriques incluent précision, rappel et **F2** (rappel pondéré deux fois plus que la précision), définis dans `src/features/lorebase/lorebase-bench-core.js:269-313`.

Ce dispositif illustre le motif **LLM-as-a-judge**, avec ses limites :

- le juge peut partager les biais du modèle évalué, surtout s'il s'agit du même modèle (le code indique que le juge est le modèle LoreBase, utilisé aussi en High Accuracy) ;
- les labels sont subjectifs et dépendent de la scène ;
- les résultats servent à **comparer des réglages**, pas à certifier une qualité absolue.

### Pourquoi ces deux outils sont importants

Sans mesure, les réglages de mémoire sont de l'intuition : augmenter le top-k améliore le rappel mais ajoute du bruit et des tokens ; changer de re-rank peut améliorer un jeu de questions et en dégrader un autre. Recall Lab et le banc LoreBase sont les deux endroits où le projet transforme ces arbitrages en chiffres. Leur limite commune est la représentativité des questions et des scènes : un score élevé sur un jeu construit pour la démonstration ne garantit pas le comportement sur une campagne réelle.

---

## 2.11 Fiabilité, budgets, cache et files d'attente

Un système de mémoire fondé sur des appels réseau et des modèles probabilistes doit tenir compte des pannes, des délais et des coûts. VectTauri applique plusieurs motifs d'ingénierie :

| Motif | Rôle | Où |
|---|---|---|
| **Budget de contexte** | Répartir la fenêtre entre événements, lore, pins, Story State, citations | `src/shared/scene-budget-core.js`, `src/shared/context-report.js` |
| **Budgets adaptatifs** | 15 % de la fenêtre hôte (partagé), ou cible adaptative de 8 % plafonnée à 3 500 tokens pour le seul bloc EventBase | `src/shared/context-report.js:150-170` |
| **Délais par étape** | Une lenteur ne bloque pas toute la réponse | `src/shared/timed-run.js`, `eventbase-reply.js` |
| **Annulation** | Stop annule les requêtes en cours de l'étape | `src/shared/timed-run.js`, signaux |
| **File par connexion** | Ordonner les appels et respecter le débit | `src/features/llm-provider/model-call-queue.js` |
| **Cache d'embeddings** | Éviter de recalculer le même texte ; LRU de 256 entrées | `src/features/vector-backend/embedding-cache.js:37-38` |
| **Réutilisation de recherche** | Un swipe/regenerate réutilise la recherche précédente si rien n'a changé | `src/shared/eventbase-search-reuse.js`, `eventbase-workflow.js` |
| **Réutilisation de pick LoreBase** | Un swipe réutilise le choix précédent | `src/features/lorebase/lorebase-reply.js` |
| **Repli dégradé** | Une panne de planner, de Jev ou de retrieval laisse la réponse partir | `src/features/eventbase/agentic-retrieval.js`, `eventbase-reply.js` |
| **Validation et plafonds** | Refuser une sortie tronquée, un modèle invalide ou un budget dépassé | `llm-provider-call.js`, `eventbase-extractor.js` |
| **Télémétrie locale** | Compteurs d'appels, de tokens et de cache, sans service distant | `src/features/llm-provider/llm-call-report.js` |

Les budgets sont comptés en **octets UTF-8** (environ trois octets par token en anglais et davantage en CJK). Les blocs ont des **minima protégés** : en cas de dépassement, le premier résultat, la première entrée de lore ou le premier événement de StoryArc peut être conservé au-delà du plafond, avec un signalement. C'est un choix de sécurité fonctionnelle : mieux vaut dépasser légèrement le budget que perdre le souvenir le plus pertinent. Les dépassements sont journalisés et visibles dans les diagnostics.

Les délais et les pannes produisent des **replis** : auto-sync arrêté avant la réponse, planner ignoré, sélection LoreBase retardée, etc. Le principe est qu'aucune étape de mémoire ne doit **empêcher la génération** ; en revanche, ces replis peuvent faire manquer une information, et les toasts de diagnostic servent précisément à les rendre visibles.

---

## 2.12 Confidentialité et sécurité des données d'IA

VectTauri envoie à des fournisseurs configurés :

- des messages du chat et des fenêtres de messages pour l'extraction ;
- des textes de requête et des fragments de messages pour les embeddings ;
- des scènes et des entrées de lorebook pour LoreBase/Entity-Lore/Living Lore ;
- des scènes et des événements pour le routeur et les liens StoryArc ;
- des messages pour Story State.

Le choix d'un fournisseur local (Ollama, vLLM, llama.cpp, KoboldCPP, Transformers) permet de garder ces données sur la machine ; un fournisseur distant les reçoit selon ses propres conditions d'utilisation. **Le code ne peut pas garantir ce que le fournisseur fait des données.** VectTauri n'ajoute pas de télémétrie : aucune bibliothèque d'analytique ou de rapport d'erreur distante n'a été trouvée dans `src/` lors de cet audit.

Trois mécanismes limitent les fuites accidentelles :

1. **les clés API** ne sont pas des réglages ordinaires ; elles vivent dans les emplacements de secrets de l'hôte et, sous TauriTavern, dans une copie locale du store d'extension pour le transport intégré (`src/features/vector-backend/builtin-credentials.js:14-29, 59-68`) ; aucun chiffrement de cette copie n'apparaît dans le dépôt (voir section 9) ;
2. **les événements stockés sont traités comme non fiables** : les macros et balises susceptibles de forger un bloc mémoire sont neutralisées avant injection (`src/shared/eventbase-injection-core.js:1-22, 86-108`) ;
3. **les écritures d'autres extensions** via l'API publique sont soumises à l'accord de l'utilisateur, sauf désactivation explicite (`Suppress all warnings`).

Ces protections ne constituent pas une barrière contre une injection de prompt sophistiquée ni contre un fournisseur malveillant. Elles s'appliquent au **formatage des blocs mémoire au moment de la réponse** ; elles ne constituent pas un filtre sémantique général. En particulier, les fenêtres de chat et les événements voisins sont envoyés au modèle d'extraction, et les scènes et entrées de lorebook sont envoyées aux modèles de sélection et de rédaction, sans détection d'instructions malveillantes dans ces contenus (`src/features/eventbase/eventbase-extractor.js:532-579`, `src/features/eventbase/eventbase-memory-neighbors.js:45-53`). Le rapport les présente donc comme des **réductions de risque ciblées**, pas comme une garantie.

---

## 2.13 Ce que VectTauri n'utilise pas (et les confusions à éviter)

| Idée reçue | Réalité |
|---|---|
| « VectTauri fine-tune un modèle sur la campagne » | Non. Aucun entraînement ; la mémoire est un stockage externe récupéré et injecté. |
| « Le re-rank est un cross-encoder neural » | Non. C'est une formule pondérée déterministe ; un re-rank natif Qdrant optionnel utilise une formule, pas un modèle neural. |
| « Agent Mode est un agent autonome qui enchaîne des outils » | Non. Un planificateur produit des requêtes, exécutées en parallèle ; repli sur la recherche ordinaire. |
| « Summarizer Injection résume la conversation » | Non. Elle injecte les N derniers événements tels quels. C'est Story State qui produit une synthèse, et d'autres modules qui réécrivent des fiches. |
| « BM25 est utilisé sur toute la collection dans tous les modes » | Seulement sur Qdrant (vecteur sparse). En Standard, BM25 s'applique aux candidats vectoriels. |
| « Les scores de similarité prouvent que le souvenir est vrai » | Non. La similarité mesure une proximité de représentation ; la vérité factuelle dépend de l'extraction et de la source. |
| « Le LLM juge les souvenirs en production » | Non. Le juge LLM sert au banc LoreBase ; Recall Lab mesure la récupération sans juge LLM. |
| « Les vecteurs sont les souvenirs » | Non. Les vecteurs sont des index ; le texte et les métadonnées stockés restent la mémoire exploitable. |

Il n'y a pas non plus de génération d'images, de modèle multimodal, de graphe de connaissances appris par réseau de neurones, ni de quantification de modèle dans le code de l'extension. Le graphe StoryArc est un graphe de liens produit par LLM et manipulé par du code classique.

---

## 2.14 Tableau de synthèse : concept, rôle, implémentation

| # | Concept | Rôle dans VectTauri | Implémentation principale | Appel LLM ? |
|---|---|---|---|---|
| 1 | RAG / mémoire externe | Injecter les souvenirs utiles avant la réponse | `src/index.js:574-616`, `eventbase-reply.js` | Non (sauf modules spécialisés) |
| 2 | Embeddings denses | Représenter texte et requête | `embedding/providers.js`, `embedding/query-embedding.js` | Non (modèle d'embedding) |
| 3 | Similarité cosinus | Mesurer la proximité sémantique | `builtin-qdrant.js:555`, `eventbase-search.js` | Non |
| 4 | Recherche vectorielle / ANN | Retrouver les candidats sémantiques | `vector-backend/standard.js`, `qdrant.js` | Non |
| 5 | BM25+ | Retrouver les mots exacts, les noms rares | `keyword-search/bm25-scorer.js` | Non |
| 6 | Vecteur sparse | Index lexical natif Qdrant | `vector-backend/sparse-vector-encoder.js`, `builtin-qdrant.js:547-556` | Non |
| 7 | Fusion hybride / RRF | Combiner sens et mots | `vector-backend/hybrid-search.js:278-370` | Non |
| 8 | Re-rank pondéré | Affiner l'ordre par importance, persistance, récence | `eventbase-retrieval.js:44-192` | Non |
| 9 | Diversification | Éviter qu'un type d'événement occupe toutes les places | `event-variety-core.js:35-63` | Non |
| 10 | Extraction structurée | Fabriquer des événements JSON | `eventbase-schema.js`, `eventbase-extractor.js`, `prompts-i18n.js` | **Oui** |
| 11 | Extraction consciente de la mémoire | Éviter les doublons, lier les mises à jour | `eventbase-memory-neighbors.js`, `updates` | **Oui** (dans le même appel) |
| 12 | Planification de requêtes | Chercher sous plusieurs angles | `agentic-retrieval.js:10-23`, 425-445 | **Oui** |
| 13 | Routage narratif | Choisir le chemin de récupération d'une question passée | `story-arc-core.js`, `story-arc-retrieval.js` | **Oui** |
| 14 | Liaison d'événements | Construire les fils et la chronologie | `story-arc-links.js`, `story-arc-links-core.js` | **Oui** |
| 15 | Synthèse d'état | Décrire la situation présente | `vecttauri/story-state.js`, `story-state-prompts.js` | **Oui** |
| 16 | Sélection de lore (Jev) | Noter chaque entrée par probabilité d'utilité | `lorebase/lorebase-jev-core.js` | **Oui** (modèle de décision externe) |
| 17 | Sélection de lore (LLM) | Choisir des entrées en High Accuracy | `lorebase/lorebase-pick-core.js` | **Oui** |
| 18 | Rédaction de fiches | Créer/mettre à jour des entrées | `entity-lore/`, `lorebase/`, `living-lore/` | **Oui** |
| 19 | Édition ciblée | Corriger une entrée avec preuves | `living-lore/living-lore-prompts.js` | **Oui** |
| 20 | LLM-as-a-judge | Proposer des labels pour le banc LoreBase | `lorebase/lorebase-bench-judge-core.js` | **Oui** (évaluation) |
| 21 | Mesure de récupération | Recall@K, MRR, nDCG, contamination | `recall-lab/recall-lab-core.js` | Non (embeddings facturables) |
| 22 | Budgets et repli | Tenir dans le contexte et ne pas bloquer la réponse | `src/shared/timed-run.js`, `context-report.js`, `retrieval-budget.js` | Non |
| 23 | Cache et files | Réduire coûts, latence et débit | `embedding-cache.js`, `model-call-queue.js` | Non |
| 24 | Défense des blocs mémoire | Neutraliser macros et balises dans les événements | `src/shared/eventbase-injection-core.js` | Non |
| 25 | Citations exactes / Quote similar wording | Retrouver les mots du message dans les vieux messages, puis des formulations proches par embedding | `eventbase/exact-quotes.js` | Non (embedding optionnel) |
| 26 | Enrichissements déterministes | Tiers de mémoire, consolidation, indices d'état/présence, fils et dates | `eventbase/memory-tiers.js`, `eventbase/eventbase-retrieval.js` | Non (heuristiques) |

**À retenir.** Les concepts d'IA de VectTauri ne se réduisent pas aux appels LLM. Le socle est une **chaîne de récupération hybride** (vecteurs + BM25 + RRF + re-rank), alimentée par une **extraction structurée**. Les LLM interviennent à des endroits ciblés : fabriquer la mémoire, la mettre à jour, planifier certaines recherches, router les questions narratives et écrire ou choisir du lore. L'architecture est modulaire, ce qui permet de comprendre et de contrôler chaque étape — et c'est aussi ce qui rend le nombre de réglages et les interactions complexes.
