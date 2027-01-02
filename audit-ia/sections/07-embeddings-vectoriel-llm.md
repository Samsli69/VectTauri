# 7. Embeddings, backends vectoriels, moteur de recherche et appels LLM

> Audit IA de VectTauri, commit `301c129e`. Périmètre : `src/features/{embedding,vector-backend,keyword-search,llm-provider}/`, `src/index.js`, tests et docs techniques associés.
> **Statut des preuves** : ✅ confirmé par le code (et le test indiqué) · ◐ inféré du code/commentaires, non exécuté contre un serveur réel · ○ non vérifié dans ce dépôt (service externe) · renvois `:L-L` sans chemin = citation précédente. **Tests exécutés** : 10 fichiers, **431 tests passés** (détail en 7.9).

## 7.1 Concepts et schéma mental

| Concept | Définition | Ce que le code fait réellement |
|---|---|---|
| **Embedding** | Vecteur de réels représentant le sens d'un texte ; sa longueur est la *dimension*. | Aucune dimension imposée : mesurée sur le premier vecteur (`src/features/vector-backend/builtin-qdrant.js:855-867`), mémorisée par modèle pour la clé de cache (`src/features/vector-backend/embedding-cache.js:102-105`). |
| **Similarité cosinus** | Angle entre deux vecteurs : 1 = identiques, 0 = orthogonaux ; indépendante de la norme. | Calcul direct dans le shim (`src/features/vector-backend/builtin-similharity.js:616-629`) et outil partagé (`src/shared/vector-math.js:8-22`) ; Qdrant est créé avec `distance: 'Cosine'` (`src/features/vector-backend/builtin-qdrant.js:555`). Métrique interne de Vectra : hors dépôt ○. |
| **Produit scalaire / normalisation** | Le cosinus est le produit scalaire de vecteurs normalisés. | Les vecteurs ne sont pas normalisés avant envoi ; c'est la distance `Cosine` de Qdrant ou le cosinus client qui normalise ◐. |
| **ANN / index** | Recherche approchée des plus proches voisins. | **Aucune configuration HNSW dans le dépôt** (recherche vaine dans `src/`, `index.js`, `tests/`, `Doc/technical/`) ✅ ; Qdrant applique donc ses réglages par défaut ◐. Côté client, seuls des plafonds de candidats : A1 `min(100, max(10, 2×topK))` (`src/features/keyword-search/bm25-scorer.js:877-879`), A2 `min(3×topK, 100)` (`src/features/vector-backend/hybrid-search.js:129`), A3 `4×topK` par bras (`src/features/vector-backend/qdrant.js:1192`). |
| **BM25 / BM25+** | Score lexical : fréquence saturée, normalisée par la longueur, pondérée par la rareté (IDF). | BM25+ avec `log(1+tf)`, `k1=1.5`, `b=0.75`, `delta=0.5`, bonus de couverture +10 % (`src/features/keyword-search/bm25-scorer.js:30-32, 680-725`). |
| **IDF** | Rareté d'un terme : `log((N−df+0.5)/(df+0.5))`. | `max(0, log(...)) + delta` (`src/features/keyword-search/bm25-scorer.js:518-526`), sur les candidats ou sur tout le corpus (`src/features/vector-backend/corpus-stats.js:183-205`). |
| **Vecteur sparse** | Vecteur creux `{indices, values}` : seuls les termes présents sont stockés. | Qdrant : tokens du texte + mots-clés hachés FNV-1a 32 bits, TF brut en valeur (`src/features/vector-backend/sparse-vector-encoder.js:29-36, 56-84`) ; l'IDF est délégué à Qdrant via `modifier: 'idf'` (`src/features/vector-backend/builtin-qdrant.js:556`). |
| **RRF** | Fusion par rang : `Σ 1/(k + rang)` sur plusieurs listes. | Trois mécanismes distincts : RRF natif Qdrant (`src/features/vector-backend/builtin-qdrant.js:131-133, 1431-1451`), RRF client A2 puis re-score par signaux (`src/features/vector-backend/hybrid-search.js:278-374`), pondération linéaire (`:388-435`). |
| **Re-rank** | Réordonner les candidats avec un signal supplémentaire. | Re-rank BM25 des candidats ANN (A1), fusion/RRF (A2/A3), puis re-rank final EventBase à poids (`src/features/eventbase/eventbase-retrieval.js:180-191`), éventuellement délégué à Qdrant (opt-in). Aucun modèle *cross-encoder* ✅. |
| **Métadonnées / payload** | Champs associés à un point : importance, fraîcheur, mots-clés, modèle source. | Payload Qdrant (`importance`, `should_persist`, `source_window_end`, `keywords`, `embeddingSource/Model`, `src/features/vector-backend/builtin-qdrant.js:936-963`) ; métadonnées Vectra dans le store de chunks (`src/features/vector-backend/builtin-store.js:1-18`). |

**Écriture d'un souvenir** :
```text
Texte + mots-clés + métadonnées
  ├─(Standard)─► /api/vector/insert ou shim /chunks/insert ─► Vectra vectors/{source}/{collection}/{model}/
  └─(Qdrant)──► sparse FNV-1a+TF + chunkPayload + poinçon source/modèle
                ─► /api/plugins/similharity/chunks/insert ─► Qdrant dense + text_sparse (ou REST intégré)
```
Le passage unique est `insertVectorItems` (`src/features/vector-backend/vector-api.js:487-644`) : lots, file de débit et *hedge* y vivent, pas dans
les backends. Les backends implémentent `VectorBackend` (`src/features/vector-backend/backend-interface.js:18-214`) et sont choisis par
`settings.vector_backend` (défaut `qdrant`, `src/index.js:155`) avec repli `standard` (`src/features/vector-backend/backend-registry.js:367-378`).

**Lecture d'un souvenir** :
```text
Texte de requête
  ├─ searchPieces() : découpe selon la taille du fournisseur (500–6 000 « tokens » estimés)
  ├─ getQueryVector() : identité (provider, model, endpoint) ─► cache exact SHA-256 (LRU 256, single-flight)
  │                      ─► embedQuery (plugin ou WebView) ─► 1 retry
  └─ queryCollection() : A3 Qdrant natif | A2 hybride client | A1 BM25 sur ANN
        ─► EventBase : filtre importance → re-rank cosinus/importance/persistance/fraîcheur/ancre → coupe
```
Un texte trop long n'est pas tronqué : il est découpé en morceaux **tous** embeddés et cherchés, puis fusionnés par le
meilleur score (`src/features/embedding/search-pieces-core.js:60-67`, `src/features/eventbase/eventbase-retrieval.js:943-954`) ; le plafond
`eventbase_max_search_pieces` (défaut 4, `src/index.js:390`) ne garde que des morceaux espacés régulièrement
(`src/features/eventbase/eventbase-retrieval.js:408-448`). Constats négatifs : pas de HNSW/quantisation configurés (`src/features/vector-backend/builtin-qdrant.js:537-565`),
pas de *cross-encoder* ✅, pas de continuation ni de troncature partielle d'une réponse coupée (un « cut » est rejeté,
`src/features/llm-provider/completion-finish.js:11-17, 57-68` ; `src/features/eventbase/eventbase-extractor.js:130-139`), aucune dimension imposée par le code : le transport
intégré compare la dimension de la collection et celle du lot avant l'écriture (`src/features/vector-backend/builtin-qdrant.js:543-550, 855-867`), tandis que la voie plugin laisse Qdrant refuser puis traduit l'erreur (`src/features/vector-backend/qdrant.js:70-120`).

## 7.2 Embeddings : fournisseurs, formats, cache

### 7.2.1 Fournisseurs déclarés

| Id | Nom | Local ? | Modèle / URL / clé | Profil | `searchPieceTokens` | Requête |
|---|---|---|---|---:|---|
| `transformers` | Local (Transformers) | oui | aucun champ | non | 4000 | hébergé par ST ; le WebView ne l'embarque pas (`src/shared/embedding-sources.js:5-13`) |
| `ollama` | Ollama | oui | URL + modèle | optionnel | 2000 | WebView `/api/embeddings`, 1 texte/requête (`src/features/vector-backend/builtin-embedding.js:179-197`) |
| `vllm` | vLLM | oui | URL + modèle | non | 6000 | WebView `/v1/embeddings` (`src/features/vector-backend/builtin-embedding.js:66-68, 334-345`) |
| `llamacpp` | llama.cpp | oui | URL + modèle | obligatoire | 500 | WebView `/v1/embeddings` |
| `koboldcpp` | KoboldCPP | oui | URL + modèle | obligatoire | 500 | WebView `/v1/embeddings` |
| `custom` | Custom (OpenAI-compatible) | non | URL + modèle + clé | obligatoire | 6000 | WebView `/embeddings` + `Authorization` |
| `openrouter` | OpenRouter | non | modèle + clé ST | non | 6000 | WebView `https://openrouter.ai/api/v1/embeddings` |
| `electronhub` | Electron Hub (héritage) | non | modèle + clé | non | 6000 | WebView `/embeddings` ; non proposé dans l'UI |

Sources : `src/features/embedding/providers.js:34-125`, types de profil `src/features/embedding/embedding-profile-core.js:17-22`, UI à cinq choix
(`src/features/settings-panel/core-page-markup.js:84-91`), correspondance profil → fournisseur effectif (`src/features/settings-panel/connection-rows.js:142-159, 282-301`). Le
fournisseur effectif d'un profil est `ollama`, `llamacpp`, `koboldcpp` ou `custom`, jamais la chaîne
`connection_profile`. `resolveEmbeddingProfile()` lit URL, modèle et clé du profil (`src/features/embedding/providers.js:164-184`) ; un problème
(profil absent/incompatible, Similharity < 3.4.0, URL ou modèle manquant) bloque avant toute requête
(`src/features/embedding/embedding-profile-core.js:56-67, 84-105`). llama.cpp, KoboldCPP et Custom n'embeddent que par Similharity, qui transmet
l'**identifiant** de clé (`secret_id`) et non la clé (`src/features/embedding/embedding-profile-core.js:24-39`, `src/features/embedding/providers.js:346-352`) ; les
routes SillyTavern les refusent (`src/features/vector-backend/standard.js:355, 683`).

### 7.2.2 Où l'embedding s'exécute

- Hors TauriTavern, les routes plugin (`/get-embedding`, `/batch-embeddings`, `/chunks/*`) font appeler le fournisseur
  côté serveur (`src/features/embedding/query-embedding.js:71-97`). Dans TauriTavern, `installBuiltinSimilharityTransport()` installe un shim
  qui intercepte ces routes (`src/features/vector-backend/backend-registry.js:18-20` ; table `src/features/vector-backend/builtin-similharity.js:1230-1277`) et embedde dans le
  WebView via `builtin-embedding.js` pour `custom, electronhub, llamacpp, koboldcpp, vllm, ollama, openrouter`
  (`src/shared/embedding-sources.js:11-13`). `transformers` répond 501 sur ces routes avec Qdrant mais reste utilisable sur
  Standard, où TauriTavern embedde dans `/api/vector/query` (`src/features/embedding/providers.js:241-250`, `src/features/vector-backend/builtin-similharity.js:1011-1025`, `README.md:1204`).
- `canEmbedQueryTexts()` résume la matrice de la **route batch** : sur Standard sous TauriTavern, elle accepte aussi les sources WebView (`src/features/embedding/providers.js:241-250`) ; en revanche, la requête simple `embedQuery` de Standard ne renvoie un vecteur que pour les sources « côté client » (`custom`, `electronhub`, `src/shared/embedding-sources.js:5`), et `null` pour les autres, embeddées par l'hôte (`src/features/vector-backend/standard.js:562-566`). Le backend Qdrant, lui, demande toujours un embedding (`src/features/vector-backend/qdrant.js:1067-1080`), qui peut échouer en 501 si la source n'est pas embeddable dans le WebView.
- **Batching** : l'insert envoie 1 texte par requête pour `transformers/ollama/llamacpp/koboldcpp`, sinon
  `insert_batch_size` (défaut 50) (`src/features/vector-backend/vector-api.js:501-510`, `src/index.js:183`). Le shim WebView re-découpe les lots
  OpenAI-compatibles en **32 textes** (`src/features/vector-backend/builtin-embedding.js:22, 142-168`) et Ollama en **1 requête par texte**
  (`:179-197`). Qdrant découpe en outre les lots de 100 (`src/features/vector-backend/qdrant.js:547-553`). L'envoi groupé d'un
  `batch-embeddings` est délégué au plugin (`src/features/embedding/query-embedding.js:124-145`).
- **Format** : forme OpenAI (`data[].embedding`, tri par `index`) vérifiée nombre/longueur (`src/features/vector-backend/builtin-embedding.js:155-165`),
  Ollama `embedding[]` (`:191-193`), plugin `{embedding}`/`{embeddings}` (`src/features/embedding/query-embedding.js:115-117, 137-140`).

### 7.2.3 Identité, dimensions, compatibilité

- Clé de cache : `provider + model + endpoint + dimension + SHA-256(texte trimmé)` (`src/features/vector-backend/embedding-cache.js:73-75`) ; endpoint
  déduit du profil, de l'URL ollama/vLLM, d'OpenRouter ou d'Electron Hub (`src/features/vector-backend/vector-api.js:681-720`) ; sans identité de
  modèle lisible, pas de cache (`src/features/vector-backend/vector-api.js:729-738, 772-773`).
- Un changement de modèle/dimension casse la compatibilité : Qdrant refuse la mauvaise taille (`src/features/vector-backend/qdrant.js:70-103,
  618-623`), le shim vérifie la taille stockée contre celle du lot (`src/features/vector-backend/builtin-qdrant.js:543-550, 855-867`). Les résultats
  d'un autre modèle sont écartés : filtre `embeddingSource/Model` (`src/features/vector-backend/qdrant.js:250-269`) et filtre côté shim
  (`src/features/vector-backend/builtin-similharity.js:676-704`). À l'insertion, le poinçon d'un item importé est conservé, sinon remplacé par la
  source/modèle de la requête (`src/features/vector-backend/standard.js:371-387`, `src/features/vector-backend/builtin-qdrant.js:943-955`).
- **Texte long** : mesure majorante (1/caractère CJK, 1,3/mot latin, 1/lettre d'une autre écriture, au moins un quart
  des caractères non espacés) (`src/features/embedding/search-pieces-core.js:14-25`, `src/shared/text-windows.js:15, 34-35`), découpe aux fins de ligne,
  de phrase, puis aux espaces, puis en tranches (`src/features/embedding/search-pieces-core.js:27-67`).

### 7.2.4 Cache exact, lots, erreurs et débit

- Cache LRU 256 entrées (`src/features/vector-backend/embedding-cache.js:38, 105-112`), clé sans texte ni secret, SHA-256 (`:84-89`) ; sans
  `crypto.subtle`, contournement « bypassed » plutôt qu'une clé faible (`:78-80, 239-244`). Deux appelants du même texte
  partagent une requête en vol ; la requête n'est abandonnée que si tous les abonnés annulent (`:17-21, 264-299`).
  Compteurs de session, sans texte (`:49-50, 115-138`). Un HTTP 400 « input trop long » isole le texte fautif et
  retente les autres seuls (`:195-217`, test `tests/embedding-cache.test.js:172-188`).
- **Erreurs de configuration** : 401/403 ou clé refusée, même emballés dans un 500/502 Similharity, sont classés
  `invalid_model_config` et jamais retentés (`src/features/embedding/embedding-request-failure.js:26-50` ; test
  `tests/query-embedding-retry.test.js:88-99, 141-159`). **Requête** : un seul retry après 1 s ou `Retry-After`
  (plafonné 60 s), sauf erreur non retryable ou signal annulé (`src/features/vector-backend/vector-api.js:777-800`, `src/shared/retry.js:5-26`).
- **Insertion** : 4 tentatives, backoff 5 s → 8 s, `Retry-After` respecté (`src/features/vector-backend/vector-api.js:387-425`,
  `src/shared/constants.js:123-137`), et *hedge* optionnel : au-delà de `vector_hedge_after_ms` (défaut 15 s,
  `src/index.js:439`), requête identique sur connexion neuve, jusqu'à 3 *hedges*, la première gagne
  (`src/features/vector-backend/vector-api.js:217-384`). Hedge désactivé pour `transformers/ollama/llamacpp/koboldcpp` (`:520-535`), borné par un
  budget d'essais partagé (`:512-514, 557-559`). Erreurs classées `busy/unreachable/setup/server` pour l'UI
  (`src/features/vector-backend/embedding-failure.js:10-32`) ; Qdrant distingue stockage endommagé, absence de réponse et 5xx
  (`src/features/vector-backend/qdrant-failure.js:17-18, 47-58, 68-105`).
- **Débit** : file clé `embedding_provider + embedding_connection_profile_id` (`src/features/vector-backend/vector-api.js:116-131`) ; défaut
  `rate_limit_calls=60` sur 60 s (`src/index.js:173-174`). Exemptions : `transformers, ollama, llamacpp, koboldcpp`
  seulement (`src/features/vector-backend/vector-api.js:501, 618-621`) ; vLLM et Custom sont limités, bien que vLLM soit `local: true`
  (`src/features/embedding/providers.js:61`). Les **requêtes** (`getQueryVector`) ne passent pas par la file : la limite ne couvre que les
  insertions ✅.
- **Annulation et budgets** : chaque requête prend un signal (étape de *timed run*, `src/features/embedding/query-embedding.js:77-82`) ; un
  insert s'arrête à l'abort (`src/features/vector-backend/vector-api.js:518, 549, 571-584`). Budget de récupération par défaut 15 s (borné 3–120 s)
  (`src/shared/constants.js:60-70`) ; un embedding lent (≥ 2/3) est journalisé sans toast
  (`src/features/embedding/embedding-latency-warning.js:39-53, 90-105`). POST limités à 120 s (`src/features/vector-backend/standard.js:457-464`, `src/features/vector-backend/qdrant.js:595-600`),
  REST intégré à 60 s (`src/features/vector-backend/builtin-qdrant.js:28, 263-266`).

## 7.3 Backends vectoriels et stockage

### 7.3.1 Tableau comparatif

| Critère | Standard (Vectra) | Qdrant via Similharity | Qdrant via transport intégré |
|---|---|---|---|
| Implémentation | `standard.js` | `qdrant.js` | `builtin-qdrant.js` |
| Stockage | Vectra, `vectors/{source}/{collection}/{model}/` (`src/features/vector-backend/standard.js:503-506, 610-614`) ; métadonnées par le plugin/shim | serveur Qdrant, collections par chat ou `vecttauri_main` multi-locataires | REST Qdrant direct (`src/features/vector-backend/builtin-qdrant.js:251-340`) |
| Dense + sparse | dense seul | dense sans nom + `text_sparse` | idem |
| Hybridation | BM25 client ou fusion RRF/pondérée client | RRF Qdrant + cosinus relu | RRF Qdrant + cosinus relu |
| Re-rank serveur | non | opt-in formule Qdrant ≥ 1.13 (`src/features/vector-backend/qdrant.js:1296-1408`) | opt-in même contrat (`src/features/vector-backend/builtin-qdrant.js:1453-1564`) |
| Métadonnées | plugin/shim requis ; la route native ST ne stocke pas les mots-clés (`src/features/vector-backend/standard.js:361-364`) | payload Qdrant | payload Qdrant |
| Changements | non | Qdrant ≥ 1.8 via plugin 3.4.19 (`src/features/vector-backend/qdrant.js:67-68, 964`) | Qdrant ≥ 1.8 (`src/features/vector-backend/builtin-qdrant.js:122-129`) |
| Santé | `/api/vector/list` 200 ou 500 = OK (`src/features/vector-backend/standard.js:196-214`) | `/backend/health/qdrant` (`src/features/vector-backend/qdrant.js:411-425`) | `/collections` + version (`src/features/vector-backend/builtin-qdrant.js:455-506`) |

### 7.3.2 Chemins A1, A2, A3 — règles exactes

`hybridSideOf()` (`src/features/vector-backend/vector-api.js:843-846`) puis `queryCollection()` (`:916-946`) : **A3** si le backend déclare
`supportsHybridSearch()` (vrai pour Qdrant, `src/features/vector-backend/qdrant.js:1055-1057`) et `hybrid_native_prefer !== false` (défaut vrai,
`src/index.js:276`) ; **A2** sinon si `keyword_scoring_method === 'hybrid'` (défaut, `src/index.js:228`) ; **A1** sinon.
- Sur Qdrant, **Method est masqué dans l'UI** (`src/features/settings-panel/settings-panel.js:965-979`) : la fusion reste native, même avec une
  valeur `bm25` enregistrée ; dans le transport intégré, le `rrfK` client (défaut 60, `src/index.js:275`) n'est pas envoyé, `RRF_QUERY` reste la
  fusion RRF par défaut du serveur, commentée « constante 2 » (`src/features/vector-backend/builtin-qdrant.js:131-133`). La voie plugin transmet en revanche `rrfK` dans `hybridOptions` (`src/features/vector-backend/qdrant.js:1222-1226`). Sur Standard, EventBase
  force `keyword_scoring_method = eventbase_keyword_scoring_method || 'bm25'` (`src/features/eventbase/eventbase-search.js:29`) : A1 par
  défaut, A2 seulement si le réglage interne `eventbase_keyword_scoring_method` vaut `hybrid` — réglage non exposé dans l'UI, donc un cas théorique d'édition manuelle ; README 147 dit « toujours A1 », ce qui est vrai en usage normal.
- **A3** renvoie un **ordre RRF** mais un **score cosinus** : une requête dense parallèle récupère le cosinus réel
  (`src/features/vector-backend/qdrant.js:1194-1206, 1268-1286`), le score RRF restant dans `fusionScore` ; un hit purement lexical hors de la
  fenêtre dense obtient 0 et tombe sous tout seuil (`:1199-1205`). En multi-collections LoreBase, aucun cosinus n'est
  relu : scores RRF (`:1097-1133`). **A2** fusionne par RRF ou pondération (`src/features/vector-backend/hybrid-search.js:208-224`). **A1** combine
  `0,5×vecteur + 0,5×BM25 normalisé` (`src/features/vector-backend/vector-api.js:1055-1062`, `src/features/keyword-search/bm25-scorer.js:812-868`).
- Sans similarité fournie par l'hôte, le shim fabrique des scores dérivés du rang (`1 − i/N × 0,5`) et lève
  `scoresSynthetic` pour qu'ils ne soient pas lus comme des cosinus (`src/features/vector-backend/standard.js:663-677`, `src/features/vector-backend/builtin-similharity.js:631-636`).

### 7.3.3 Stockage et création des collections Qdrant

- `ensureCollection()` envoie `{vectors: {size, distance: 'Cosine'}}` et, si natif, `sparse_vectors: {text_sparse:
  {modifier: 'idf'}}` (`src/features/vector-backend/builtin-qdrant.js:555-556`) — **rien d'autre** (pas de HNSW, quantisation, `on_disk`) ✅. Une
  collection de mauvaise dimension est refusée (`:543-546`), une collection antérieure sans `text_sparse` aussi
  (`:521-551`).
- **Index de payload** : `INDEX_CONFIGS` crée `keyword/integer/bool/text` sur `keywords`, `text`, `hash`, `timestamp`,
  `importance`, `source_window_end`, `timeline_sort_key`, `should_persist`, etc. (`src/features/vector-backend/builtin-qdrant.js:342-365`), et des
  index de tenant `is_tenant: true` pour `content_type`, `type`, `sourceId` (`:342-345, 440-453`). Passe différentielle,
  index refusé signalé sans bloquer les autres (`:394-420`).
- **Upsert** : ID = hash ou UUID (`:221-231`), vecteurs `{'': dense, text_sparse: sparse}` si natif (`:933-934`),
  payload avec texte, hash, type, sourceId, poinçon, `timestamp`, `messageIndex`, `importance`, `keywords`,
  `should_persist` (`:936-963`) ; écriture sérialisée par collection (`:974-1016`, `builtin-write-order.js`).
- **Multi-locataires** : l'option `qdrant_multitenancy`, **désactivée par défaut** (`src/index.js:165`), fait vivre toutes les collections dans une collection partagée (`vecttauri_main` par défaut, ou `qdrant_shared_collection`). Quand elle est désactivée, chaque collection a sa propre collection Qdrant (`src/features/vector-backend/qdrant-target.js:64-69`) ;
  chaque point porte `content_type = collectionId` et chaque requête un filtre (`src/features/vector-backend/qdrant-target.js:12-21, 64-69`,
  `src/features/vector-backend/qdrant.js:572-575`) ; la recherche multi-collections filtre sur `content_type_any` (`src/features/vector-backend/qdrant-target.js:19-21`,
  `src/features/vector-backend/qdrant.js:1117`). Le commentaire `src/features/vector-backend/qdrant.js:11` cite encore `vectfox_main`, obsolète face au constant
  `vecttauri_main` (`src/features/vector-backend/qdrant-target.js:12-14`).
- **Verrou de tokenizer** : les sparse sont hachés dans la tokenisation CJK active ; un point « sentinelle » stocke
  `cjk_tokenizer_mode`, comparé avant chaque recherche hybrid, avec demande de revenir en arrière en cas de mismatch
  (`src/features/vector-backend/tokenizer-lock.js:1-14, 70-101`, `src/features/vector-backend/qdrant.js:132-167, 1170-1174`). À l'insertion, le mode effectif est estampillé,
  un mode différent refusé (`src/features/vector-backend/builtin-qdrant.js:877-921`, `src/features/vector-backend/qdrant.js:539-545, 625-629`), et le verrou est **par tenant**
  dans une collection partagée (`src/features/vector-backend/builtin-qdrant.js:606-612, 692-704`) — README 470 dit « chaque collection », précision
  manquante.
- **Lecture des hash** : paginée par `VECTOR_LIST_LIMIT` (10000, `src/shared/constants.js:39`) ; un 404 est une absence
  prouvée marquée `collectionAbsent`, tout autre échec lève pour ne jamais faire croire à une suppression
  (`src/features/vector-backend/standard.js:121-142, 230-286`, `src/features/vector-backend/qdrant.js:491-518`).

### 7.3.4 Re-rank final

- **JS EventBase** : `w_cosine×similarité + w_importance×importance/10 + w_persist×persist + w_recency×fraîcheur +
  bonus d'ancre`, poids par défaut 0,55/0,20/0,15/0,10 normalisés, ancre 0,20 (`src/features/eventbase/eventbase-retrieval.js:121-191`,
  `src/index.js:444-447, 452-455`) ; la similarité lue est `vectorScore` sinon `score` (`src/features/eventbase/eventbase-search.js:40-44`).
- **Qdrant** : `hybridQueryWithRerank()` (Qdrant ≥ 1.13) applique une formule `cosinus?, importance/10, persist,
  exp_decay fraîcheur` ; **le terme « cosinus » reçoit en réalité le score RRF `$score`** (`src/features/vector-backend/builtin-qdrant.js:1469-1481,
  1513-1530`). D'où `eventbase_native_rerank` **off par défaut** (`src/index.js:483`, migration forcée
  `src/app/settings-migration-forced-values.js:39-44`) et une corrélation de Spearman jugée insuffisante
  (`Doc/technical/hybrid-backend-comparison.md:151-153`). Échec → repli sur `hybridQuery()` puis re-rank JS
  (`src/features/vector-backend/qdrant.js:1394-1407`).

## 7.4 Moteur de recherche : tokenisation, BM25, hybride, RRF

### 7.4.1 Tokenisation

- **Modes** : `intl` (défaut), `jieba`, `jieba_tw`, `tiny_segmenter`, `korean`, `others` (`src/features/keyword-search/language-modes.js:19-26, 32`),
  chacun avec ses mots vides (en, zh-Hans, zh-Hant, ja, ko) (`:20-25, 38`).
- **Scripts segmentés** (han, kana, hangul, thaï, lao, birman, khmer) : `Intl.Segmenter` avec locale déduite, fusion des
  suites de caractères isolés pour garder les noms propres, repli en bigrammes si l'API manque
  (`src/features/keyword-search/script-segmentation.js:22-34, 79-94` ; `src/features/keyword-search/bm25-scorer.js:900-951, 992-1037`). **Jieba** : WASM/dictionnaires fournis
  dans `src/vendor/`, chargement paresseux, chaque étape bornée à 30 s, retombée sur `intl` en cas d'échec en exposant le
  mode réellement utilisé (`src/features/keyword-search/bm25-scorer.js:36-49, 65-87, 109-120`).
- **Latin** : minuscules, séparation sur tout caractère non lettre/marque/chiffre/underscore (`\p{M}` conservé), longueur
  ≥ 2, mots vides puis Porter (`src/features/keyword-search/bm25-scorer.js:299-421, 433-474`, `src/features/keyword-search/script-segmentation.js:28-34`). Mots de ≤ 3
  caractères et nombres non stemmés (`src/features/keyword-search/bm25-scorer.js:419-421`). **Mots-clés de requête** : 30/50/70 selon le niveau
  (`src/features/keyword-search/query-keyword-extractor.js:14-18`), CJK prioritaires, ancres des 240 premiers caractères puis contexte, +10 places
  latines si le budget CJK est plein (`:71-104`), même découpage que l'index (`:34-65`).

### 7.4.2 BM25+ réellement calculé

- Par terme : `idf × (tf×(k1+1)) / (tf + k1×(1−b+b×docLen/avgDocLen))`, `tf = log(1+tf_brut)` (`src/features/keyword-search/bm25-scorer.js:680-715`) ;
  IDF `max(0, log((N−df+0.5)/(df+0.5))) + 0.5` (`:518-526`). Indexation : TF réels (`dedupe:false`), longueur = tokens de
  contenu (`:602-649`). En A2 seulement, titres et mots-clés dupliqués ×4 sans compter dans la longueur (`:619-636`,
  `src/features/vector-backend/hybrid-search.js:200-206`). Bonus de couverture : `× (1 + 0,1×couverture)` (`:717-722`).
- **IDF corpus** : `corpusStats` remplace l'IDF local si fourni ; un terme absent de la carte (titre/mot-clé) retombe
  sur l'IDF des candidats (`src/features/keyword-search/bm25-scorer.js:542-551, 654-661`) ; sinon IDF sur les seuls candidats (`:663-665`).
- **A1** : suréchantillonnage `min(100, max(10, 2×topK))` (`:877-879`), re-rank puis coupe à `topK`
  (`src/features/vector-backend/vector-api.js:1063`) ; jetons extraits puis stemmés hors CJK (`src/features/vector-backend/vector-api.js:1020-1023`). **A2** : même extraction,
  avec repli `tokenize()` si vide (`src/features/vector-backend/hybrid-search.js:480-488`). `applyBM25Scoring()` accepte des jetons pré-tokenisés
  (`src/features/keyword-search/bm25-scorer.js:812-838`).

### 7.4.3 Fusion hybride côté client (A2)

- Candidats élargis à `min(3×topK, 100)` (`src/features/vector-backend/hybrid-search.js:129-170`), BM25+ sur ces seuls candidats (`:172-206`), puis
  fusion RRF (`rrfK=60`) ou pondérée (`:208-224`). **RRF client** : accumulation `Σ 1/(k+rang+1)`, tri par RRF brut,
  puis **re-score d'affichage** : BM25 écrasé par `s/(s+3)`, mélange `0,55×vecteur + 0,45×texte` avec bonus « double
  signal » jusqu'à +8 %, unilatéraux `0,55×`/`0,60×`, rang RRF pesant 5–10 % (`src/features/vector-backend/hybrid-search.js:278-374`) ; l'ordre
  final est donc un re-score, pas le RRF pur (`Doc/technical/hybrid-backend-comparison.md:78` ; test
  `tests/hybrid-search.test.js:290-309`). Pondération : min-max des deux listes puis `α×vecteur + β×texte`, α/β 0,5/0,5
  par défaut (`src/index.js:273-274`), sensible aux extrêmes du lot (`src/features/vector-backend/hybrid-search.js:388-456`).
- Un échec du natif retombe **une seule fois** sur la fusion client (`src/features/vector-backend/hybrid-search.js:70-102`) ; le backend ne dégrade
  pas de lui-même (`src/features/vector-backend/qdrant.js:1253-1257`).

### 7.4.4 Recherche native Qdrant (A3)

- Verrou tokenizer puis sparse de requête (`src/features/vector-backend/qdrant.js:1175-1183`) ; bras dense `4×topK`, bras sparse `4×topK` sur
  `text_sparse`, fusion `{fusion: 'rrf'}` (`src/features/vector-backend/builtin-qdrant.js:1439-1448`), filtre de tenant (`src/features/vector-backend/qdrant.js:1235-1236`).
  Le transport intégré n'envoie ni `k` ni poids : `rrfK` et les poids y sont ignorés
  (`src/features/vector-backend/builtin-qdrant.js:131-133, 1437-1448` ; test `tests/builtin-qdrant.test.js:648-709`) ; la voie plugin transmet en revanche `rrfK` (`src/features/vector-backend/qdrant.js:1222-1226`). Score cosinus relu en
  parallèle (`src/features/vector-backend/qdrant.js:1206, 1271-1285`), `vectorScore/textScore/fusionScore` conservés.
- Sparse : indices FNV-1a 32 bits, valeurs TF, collisions additionnées (`src/features/vector-backend/sparse-vector-encoder.js:56-84`) ; collision
  < 0,5 % sur 5 000 jetons (`tests/sparse-vector-encoder.test.js:136-138`), TF accumulé (`:68-76`). Sur A3, seuls TF et
  l'IDF Qdrant contribuent : `k1/b`/bonus du BM25+ client ne sont pas transmis ◐.

### 7.4.5 IDF sur tout le corpus (A1/A2)

`bm25_use_corpus_idf` (défaut vrai, `src/index.js:242`) : `getCorpusStats()` lit **toutes** les pages (`FETCH_LIMIT=10000`,
`readEveryPage`), tokenise par tranches (250 chunks ou 40 ms), calcule `df` dédupliqué par document et la longueur moyenne
brute (`src/features/vector-backend/corpus-stats.js:124-134, 295-369`). Cache par `collection+backend+mode`, *stale-while-rebuild* après 256 écritures
ou 10 minutes (`:51-52, 97-105, 212-219`). Écritures/suppressions incrémentent un compteur sale
(`src/features/vector-backend/vector-api.js:57-65, 635-637, 663-665`), purge vide le cache (`:1249-1255`), export l'invalide
(`src/features/collections/collection-export.js:963`). Sans plugin, `null` et repli sur l'IDF local (`src/features/vector-backend/corpus-stats.js:262-269`,
`src/features/vector-backend/vector-api.js:1037-1053`). L'IDF d'A3 est calculé par Qdrant sur l'index sparse ◐.

## 7.5 Couche LLM : appels, validation, files, erreurs

### 7.5.1 Fournisseurs et profils

- Trois voies : **OpenRouter manuel** et **vLLM/Custom manuel** via le proxy ST `/api/backends/chat-completions/generate`
  (`src/features/llm-provider/llm-provider-call.js:482-527`), et **profil SillyTavern** `connection_profile`, chat ou text completion
  (`src/features/llm-provider/connection-profile-core.js:133-145`). Tout autre fournisseur est refusé (`src/features/llm-provider/llm-connection.js:34-67`). Validation
  précoce : modèle, clé OpenRouter (indicateur masqué), URL vLLM, profil utilisable (`src/features/llm-provider/llm-connection.js:44-67`,
  `src/features/llm-provider/llm-config-validation.js:29-57`) ; Agent Mode peut hériter de la connexion EventBase (`src/features/llm-provider/inherited-connection.js:33-53`).
- **Payload profil** : liste blanche fermée (`temperature`, `max_completion_tokens`, `reasoning_effort`,
  `custom_include_body`, `response_format` en chat ; `temperature`, `num_predict`, `n_predict` en text) — aucune URL,
  en-tête ou clé substituable (`src/features/llm-provider/connection-profile-core.js:18-29, 104-117`) ; un 401/403 ou une clé refusée est
  `model_config`, pas `auth`, car un retry échouerait pareil (`:184-195`).
- **Reasoning** : style global (`resolveModelParameterStyle`, `src/features/llm-provider/llm-provider-call.js:320-336`) : `should_send_temperature`
  (défaut vrai) ; `should_use_max_completion_tokens` (défaut faux) choisit `max_completion_tokens` sinon `max_tokens` ;
  `reasoning_effort` = `'none'` par défaut, `'minimal'` si l'ancien interrupteur exige la réflexion, `null` (omis, « model
  default ») si configuré. Envoyé en champ racine et répété dans `custom_include_body` sur la route Custom ; pour
  DeepSeek avec `none`, ajout de `thinking:{type:'disabled'}` et `reasoning:{effort:'none'}`
  (`src/features/llm-provider/connection-profile-core.js:84-102`), car ST ne transmet le champ racine que pour une liste de modèles connus
  (`src/features/llm-provider/llm-provider-call.js:493-506`). Tests : `tests/llm-provider-call.test.js:172-237, 528-579`.

### 7.5.2 Construction et format JSON

- Corps manuel : `{type:'quiet', model, messages, [tokenLimit]: maxTokens, temperature?, response_format?,
  reasoning_effort?}` + `chat_completion_source`/`custom_url` (`src/features/llm-provider/llm-provider-call.js:482-508`). `quiet` empêche
  TauriTavern d'écrire une erreur en réponse assistant ; une réponse `tauritavern-error-…` est tout de même détectée
  (`:480-481, 567-588`).
- **JSON** : Agent Mode et StoryArc appellent `callLlmForJson()` avec `responseFormat:{type:'json_object'}` et
  température 0,2 (`src/features/eventbase/agentic-retrieval.js:890-912`). EventBase n'envoie **pas** `response_format`, car forcer un objet
  supprimerait le tableau d'événements (`src/features/eventbase/eventbase-extractor.js:171-173`). Comme ST ne transmet pas toujours
  `response_format`, le code retire inconditionnellement les blocs de raisonnement et les fences, parse, puis extrait
  le premier JSON équilibré en citant la fin de réponse (`src/features/eventbase/agentic-retrieval.js:925-950`). Le parseur EventBase tolère
  fences, prose, objets uniques, tableaux multiples, ignore les enregistrements cassés et déduplique
  (`src/features/llm-provider/llm-provider-call.js:1027-1113`), après retrait d'un éventuel bloc de raisonnement (`</think>`, `</thinking>`, `</thought>`, `</reasoning>`) (`:951-970`).
- **Réponse coupée** : `finish_reason` hors `stop/end_turn/tool_calls/function_call` = « cut »
  (`src/features/llm-provider/completion-finish.js:11-17, 57-68`). EventBase transforme tout cut en échec de fenêtre et détecte aussi un JSON
  resté ouvert sans `finish_reason` (`src/features/eventbase/eventbase-extractor.js:130-139, 153-169, 628-640`). Aucune continuation.

### 7.5.3 Validation, erreurs, disjoncteur

- Réponse sans texte : classification ordonnée — budget de tokens épuisé en raisonnement (`model_config`,
  `isTokenLimitSpent`), erreur de modèle dans le corps, rejet amont distingué d'une erreur serveur, puis « aucun
  texte » (`src/features/llm-provider/llm-provider-call.js:807-915`). Un `finish_reason: length` avec contenu vide est une erreur de configuration
  permanente, pas une fenêtre vide (`:813-848`). Types neutres : `auth`, `model_config`, `connection`, `http`,
  `upstream_error`, `empty`, `parse`, `circuit_open`, plus `budget` (`:61-80, 92-101`), remappés par chaque
  fonctionnalité (`src/features/eventbase/eventbase-extractor.js:100-115`). Les 401/403 ne deviennent `auth` que si `authBranch` est actif
  (le planificateur Agent Mode le désactive, `src/features/eventbase/agentic-retrieval.js:888-912`).
- **Disjoncteur** par (connexion, modèle) : ouverture après 5 échecs classés pour 60 s, immédiate sur `model_config`,
  essai unique en half-open (`src/features/llm-provider/llm-provider-call.js:104-126, 162-210`) ; abandons appelant, timeouts et annulations ne
  comptent pas (`:112-123`).
- **Retries** : aucun retry HTTP dans `postChatCompletion`. EventBase renvoie les fenêtres échouées en 2 passes après
  5 s puis 10 s (`src/features/eventbase/eventbase-workflow.js:58, 1319-1345`) et peut découper une fenêtre sur timeout (option
  `eventbase_timeout_split_limit`, désactivée par défaut, `src/features/eventbase/eventbase-workflow.js:742-746`,
  `src/features/eventbase/eventbase-extractor.js:466-484`) ; Agent Mode retombe sur la pré-recherche ; budget épuisé = arrêt
  (`src/shared/non-retryable-error.js:1-22`). **Connectivité** : erreur de connexion classée `connection`, rejet amont
  `upstream_error`, 400/404/422 non retryables (`:1-22`).

### 7.5.4 Files, débit, timeouts, annulation

- **File modèle** par connexion : profil par ID, vLLM par URL, sinon nom du fournisseur (`src/features/llm-provider/model-call-queue.js:39-68`).
  Limite `generation_rate_limit_calls`/`_interval` (défaut 60/60 s, `src/index.js:179-180`), appels urgents prioritaires
  avec 7 places réservées (`src/features/llm-provider/model-call-queue.js:16-29`). Utilisée par Agent Mode, StoryArc, LoreBase, EventBase et Story
  State (`src/features/eventbase/agentic-retrieval.js:366-390, 579-592`, `src/features/eventbase/story-arc-links.js:245, 264`, `src/features/lorebase/lorebase-connection.js:113-118`,
  `src/features/eventbase/eventbase-extractor.js:353-358`, `src/features/vecttauri/story-state.js:437`). Un signal annulé pendant l'attente quitte la file sans
  requête (`src/shared/call-queue.js:16-19, 106-148`).
- **Timeouts** : EventBase 60 s par défaut, adaptatif optionnel (`src/features/eventbase/eventbase-extractor.js:66-68, 233-244`) ; planner Agent
  Mode 30 s, requêtes 10 s (`src/shared/constants.js:79-82`, `src/index.js:517-518`) ; LoreBase/Jev 30 s
  (`src/features/lorebase/lorebase-reply-core.js:66`) ; test de connexion 60 s (`src/features/llm-provider/connection-test.js:12-14`). Le signal combine timeout et
  signal d'étape (`ownRequestSignal`, `src/features/llm-provider/llm-call-report.js:91-101`) ; l'annulation appelant n'est pas classée panne
  fournisseur (`:120-125`). TauriTavern renvoie les timeouts en `AbortError`, convertis en `TimeoutError`
  (`src/features/llm-provider/connection-profile-core.js:170-177`, `src/features/llm-provider/llm-provider-call.js:555-565`).

### 7.5.5 Rapport de fin d'appel, usage, callback

Chaque appel envoyé est rapporté une fois : feature, connexion, provider/modèle, durée, issue
(`ok/timed-out/cancelled/failed`), tokens et fin (`src/features/llm-provider/llm-provider-call.js:444-465`, `src/features/llm-provider/llm-call-report.js:13-57`).
`cached_tokens`/`reasoning_tokens` viennent des détails fournisseur (`src/features/llm-provider/llm-provider-call.js:786-794`) ; les cumuls ne
double-comptent pas cache/raisonnement (`src/features/llm-provider/llm-call-report.js:193-220`) ; historique borné à 100 appels (`:152-175`).
Callback public `vectfox_llm_call_finished` (`src/features/public-api/public-api-core.js:26`, `src/features/public-api/public-api.js:378-387`) branché au démarrage
(`src/index.js:134`) ; payload sans clé ni ID de clé (`src/features/public-api/public-api-core.js:174-190`). Un marqueur optionnel est posé sur
le signal HTTP pour les trackers externes (`src/features/public-api/public-api.js:393-395`, `src/index.js:135`). Un callback qui lève n'échoue
jamais l'appel (`src/features/llm-provider/llm-call-report.js:227-235`).

## 7.6 Coûts et sécurité des clés

### 7.6.1 Ce qui est compté

- **Embeddings** : compteurs de session (requêtes, textes, échecs, durée, tokens **rapportés par le fournisseur**), aucun
  tarif en USD, aucune estimation depuis le texte, appels côté hôte exclus (`src/features/vector-backend/embedding-usage.js:5-30, 98-121, 130-183`).
  Tokens lus de `usage.prompt_tokens`/`input_tokens`/`total_tokens` ou `prompt_eval_count` d'Ollama (`:113-121`). Hors
  du registre de dépenses (`:14-17`).
- **Appels LLM** : coût connu seulement si le fournisseur le renvoie (`usage.cost` OpenRouter, appliqué quand le provider
  de la route est `openrouter`, `src/features/llm-provider/llm-provider-call.js:770-776`) ; sinon seuls les tokens sont comptés.
- **Plafonds locaux** : si `llm_daily_limit_usd`/`llm_monthly_limit_usd` > 0, réserve `llm_call_reserve_usd` débitée
  dans un registre `localStorage` par compte et date UTC sous Web Lock avant l'envoi ; le coût réel remplace la réserve
  (ou reste la réserve si prix inconnu) ; sans Web Locks, appels bloqués (`src/features/llm-provider/model-spending.js:11-18, 61-109`,
  `src/index.js:413-415, 559`, `README.md:507-509`). Ne couvre ni le RP ni les embeddings, ne garantit pas la facture.
- **Estimations** : « Estimate full read » calcule appels et tokens d'entrée/sortie des fenêtres planifiées au tokenizer
  de l'hôte (ou estimation par octets), tarifs saisis ou catalogue OpenRouter si correspondance exacte ; suppose toutes
  les sorties au plafond et exclut embeddings, retries, remises et surcoûts (`src/features/eventbase/extraction-preview.js:38-52`,
  `src/shared/extraction-model.js:8-12, 58`, `src/features/eventbase/content-vectorizer.js:1213-1241`). Le routage « short excerpt » (≤ 2 messages, ≤ 1 000
  caractères, sauf raisonnement/flashback/mots sensibles) utilise un profil secondaire mais les tarifs du modèle
  principal pour l'estimation (`src/features/eventbase/eventbase-extractor.js:590-606`, `src/features/eventbase/extraction-preview.js:49-50`, `README.md:505`).

### 7.6.2 Clés API

- **Côté client, présence seulement** : OpenRouter et Custom passent par ST et les slots de secrets ; les getters
  renvoient une valeur masquée (`src/shared/api-keys.js:6-57, 145-177`). Embeddings et appels manuels passent par les routes proxy
  ST ou le plugin, qui lisent la vraie clé côté serveur (`src/features/vector-backend/vector-api.js:24-26`, `src/features/llm-provider/llm-provider-call.js:337-346`). Profil :
  seule la clé ID est transmise (`src/features/embedding/providers.js:346-352`, `src/sillytavern/connection-profiles.js:146-150`).
- **TauriTavern** : le WebView ne voit que des clés masquées ; le shim garde sa propre copie d'une clé collée dans une
  boîte VectTauri, dans le store d'extension `__vecttauri_credentials` (`src/features/vector-backend/builtin-credentials.js:14-29, 59-68`,
  `src/features/settings-panel/api-key-boxes.js:35-63`) ; `/api/secrets/find` est refusé et non utilisé sous TauriTavern (`:95-118`). Choix assumé :
  l'embedding WebView, Jev et Qdrant Cloud ont besoin d'une clé lisible (Qdrant `:161-173`) ; jamais de valeur masquée
  renvoyée comme clé (`:150-159`).
- **Journalisation** : URL Qdrant expurgée, clé remplacée par `[key stored]` (`src/features/vector-backend/qdrant.js:391-393`) ; erreurs passées par
  `redactKeyMaterial`/`redactUrl` (`src/shared/server-error-text.js:31-43`, `src/features/vector-backend/builtin-safety.js:99-108`) ; une erreur de clé Qdrant
  ne contient jamais la clé (test `tests/builtin-qdrant.test.js:314-336`). En-têtes à caractères de contrôle refusés
  (`src/features/vector-backend/builtin-safety.js:60-75`). Redirections interdites pour l'en-tête `api-key`, avec repli `/proxy/<URL>` puis
  `tauri-plugin-http` sans redirection (`src/features/vector-backend/builtin-qdrant.js:144-205` ; tests `tests/builtin-qdrant.test.js:120-155,
  203-283`).

## 7.7 Ordres d'exécution internes

**Insertion.** 1) `insertVectorItems` choisit le backend (`src/features/vector-backend/vector-api.js:487-488`). 2) Calcule les sources locales et
`BATCH_SIZE` (1 pour elles, sinon `insert_batch_size`), découpe, lit le budget partagé (`:501-514`). 3) Par lot : tour de
file d'embedding (sauf local), puis `retry()` avec `callWithHedge()` ou appel direct (`:539-631`). 4) Le backend
reconstruit les paramètres fournisseur + profil (`src/features/vector-backend/standard.js:69-108`, `src/features/vector-backend/qdrant.js:331-355`) ; Qdrant encode le sparse,
verrouille le tokenizer et envoie (`src/features/vector-backend/qdrant.js:520-611`), le transport intégré garantit collection/index/sentinelle puis
upsert dense+sparse (`src/features/vector-backend/builtin-qdrant.js:869-967`), Standard passe par le plugin ou la route native. 5) Succès : métriques,
compteur IDF sali, cache Core Facts invalidé (`src/features/vector-backend/vector-api.js:633-638`) ; le registre de collection est enregistré un cran au-dessus, dans `insertEvents` (`src/features/eventbase/eventbase-store.js:576-589`).

**Recherche d'un texte.** 1) Découpe éventuelle (`src/features/eventbase/eventbase-retrieval.js:432-448`) et déduplication (`:954`).
2) `getQueryVector()` : identité → cache (`embeddingFromCacheOr`) → `embedWithOneRetry(backend.embedQuery)` → plugin
`/get-embedding` ou shim (`src/features/vector-backend/vector-api.js:764-800`, `src/features/embedding/query-embedding.js:106-122`) ; usage compté par requête réellement
envoyée (`src/features/embedding/query-embedding.js:93-95`, `src/features/vector-backend/builtin-embedding.js:129-138`). 3) `queryCollection()` résout backend/ID nu
(`src/features/vector-backend/vector-api.js:889-902`), embedde si nécessaire (`:907-914`), choisit A1/A2/A3 (`:922-946`). 4) A3 : prefetch
dense+sparse `4×topK`, filtre locataire, RRF Qdrant, cosinus parallèle, tri RRF avec score cosinus
(`src/features/vector-backend/qdrant.js:1160-1293`, `src/features/vector-backend/builtin-qdrant.js:1431-1451`) ; A1/A2 : ANN suréchantillonné puis BM25/fusion
(`src/features/vector-backend/vector-api.js:948-987`, `src/features/vector-backend/hybrid-search.js:116-261`). 5) Retour enrichi (`score`, `vectorScore`, `bm25Score`,
`normalizedBM25`, `fusionScore`, `scoresSynthetic`) (`src/features/vector-backend/vector-api.js:998-1064`, `src/features/vector-backend/hybrid-search.js:244-260`) ; EventBase
applique ensuite filtre d'importance, re-rank et coupe (`src/features/eventbase/eventbase-retrieval.js:1042-1090`). 6) Échec : `recordError`,
invalidation de santé, propagation ; un signal annulé n'est pas une panne (`src/features/vector-backend/vector-api.js:95-104, 963-966`,
`src/features/vector-backend/hybrid-search.js:80-90, 146-154`).

**Appel LLM.** 1) Résolution de la connexion et du style (`src/features/llm-provider/llm-connection.js:34-67`, `src/features/llm-provider/llm-provider-call.js:320-336`).
2) Vérification feature/signal puis réservation de budget (`src/features/llm-provider/llm-provider-call.js:406-419`). 3) Branche profil ou manuelle :
contrôle du profil, overrides en liste blanche, porte du disjoncteur, corps, `ownRequestSignal`
(`:420-430, 699-724, 510-524`). 4) Réponse : erreurs HTTP/amont, `_recordReply` (usage, fin, cut, coût OpenRouter),
texte, classification d'une réponse vide, retour `{content, finishReason, cutReason, usage, data}`
(`:530-553, 754-766, 770-794, 807-915`). 5) `finally` : disjoncteur, rapport de fin, solde de la réservation
(`:431-441`).

## 7.8 Limites et écarts entre README et code

| # | Point README | Code / preuve | Verdict |
|---|---|---|---|
| 1 | A3 « RRF côté serveur, en un seul appel » (`README.md:134`) | Deux appels du client au plugin : `hybrid-query` (RRF + dense + sparse) puis `chunks/query` dense pour le cosinus (`src/features/vector-backend/qdrant.js:1206, 1258-1272`). Le RRF tient en un appel ; en multi-collections LoreBase, un seul appel suffit (`qdrant.js:1097-1133`). | **Écart** : un seul appel pour le RRF, deux pour le cosinus |
| 2 | « Les fournisseurs locaux ne sont jamais limités » (`README.md:413`) | Exemptés : transformers, ollama, llamacpp, koboldcpp (`src/features/vector-backend/vector-api.js:501, 618-621`) ; vLLM/Custom limités, vLLM pourtant `local:true` (`src/features/embedding/providers.js:61`) | **Écart de formulation** ; défaut 60/60 s non dit (`src/index.js:173-174`) |
| 3 | Limite « des appels d'embedding » (`README.md:413`) | File seulement sur les insertions (`src/features/vector-backend/vector-api.js:618-625`) ; les requêtes ne l'utilisent pas | **Limite non documentée** |
| 4 | Hedge « une requête muette depuis 15 s est renvoyée » (`README.md:416`) | Hedge uniquement à l'insertion (`src/features/vector-backend/vector-api.js:571-581`) ; l'embedding de requête n'a qu'un retry après échec (`:777-799`) ; la recherche vectorielle elle-même n'est ni retentée ni hedgée (`src/shared/constants.js:50-62`) | **Limite non documentée** |
| 5 | Method BM25/Hybrid à l'utilisateur (`README.md:460`) | Sur Qdrant, sélecteur masqué, A3 forcé tant que `hybrid_native_prefer` n'est pas faux, réglage sans UI (`src/features/settings-panel/settings-panel.js:965-979`, `src/features/vector-backend/vector-api.js:843-846`) | **Nuance** : vrai sur Standard, sans effet sur Qdrant |
| 6 | Tokenizer verrouillé « dans chaque collection Qdrant » (`README.md:470`) | Verrou par collection **ou par tenant** en collection partagée (`src/features/vector-backend/builtin-qdrant.js:606-612, 885-920`) | **Précision manquante** |
| 7 | `transformers` avec Qdrant (`README.md:1204`) | 501 sur `/get-embedding` et `/batch-embeddings` ; OK sur Standard (`src/features/embedding/providers.js:241-250`, `src/features/vector-backend/builtin-similharity.js:1011-1025`) | **Confirmé** |
| 8 | `RRF K` « 60 typique » (`README.md:464`) | Client A2 : 60 (`src/index.js:275`) ; transport intégré : constante serveur non transmise (`src/features/vector-backend/builtin-qdrant.js:131-133`) ; voie plugin : `rrfK` transmis (`src/features/vector-backend/qdrant.js:1222-1226`) | **Nuance** |
| 9 | `Re-rank in Qdrant` ne classe pas comme le JS (`README.md:444`) | Commentaire et mesure Spearman 0,65/0,72 (`src/features/vector-backend/builtin-qdrant.js:1469-1481`), migration off (`src/app/settings-migration-forced-values.js:39-44`) | **Confirmé** |
| 10 | `vecttauri_main` (`README.md:401`) | Constant `vecttauri_main` (`src/features/vector-backend/qdrant-target.js:12-14`) ; commentaire `src/features/vector-backend/qdrant.js:11` cite encore `vectfox_main` | **Commentaire obsolète** |
| 11 | Cache 256, clé provider+model+endpoint+dimension+empreinte (`README.md:418`) | Exact (`src/features/vector-backend/embedding-cache.js:38, 73-75`) ; bypass sans SubtleCrypto (`:78-80, 240-244`) | **Confirmé**, limite non dite |
| 12 | Estimation de coût (`README.md:938`) | Tarifs OpenRouter si correspondance exacte, sinon saisis ; sorties au plafond ; embeddings/retries/liens exclus (`src/features/eventbase/extraction-preview.js:38-52`) | **Confirmé** |
| 13 | Compteurs d'embeddings, dédoublonnage WebView/hôte (`README.md:338-340`) | Dé-doublonnage par `__TAURI_RUNNING__` (`src/features/vector-backend/embedding-usage.js:204-212`) ; non validé sur hôte réel selon la doc | **Non vérifié** ○ |
| 14 | HNSW/Qdrant avancé | Aucune option HNSW dans le code ; performance ANN = réglage par défaut du serveur Qdrant | **Non vérifié** ○ (hors dépôt) |
| 15 | Fournisseurs d'embeddings : « SillyTavern profile, Transformers, Ollama, OpenRouter, vLLM » (`README.md:409`) | Le code en déclare 8 : `transformers`, `ollama`, `vllm`, `llamacpp`, `koboldcpp`, `custom`, `openrouter`, `electronhub` (`src/features/embedding/providers.js:34-125`) ; l'UI en expose 5, les autres passent par un profil ; `electronhub` est un héritage non proposé | **Documentation incomplète** |
| 16 | EventBase sur Standard « utilise toujours A1 (BM25) » (`README.md:147`) | Défaut A1, mais A2 possible si le réglage interne `eventbase_keyword_scoring_method` vaut `hybrid` (`src/features/eventbase/eventbase-search.js:29`) ; ce réglage n'est pas exposé dans l'UI | **Nuance** |

## 7.9 Références

**Code** : `src/features/{embedding,vector-backend,keyword-search,llm-provider,eventbase}/` (fichiers cités tout au long), `src/shared/{constants,retry,call-queue,api-keys,vector-math,text-windows,server-error-text,extraction-model,non-retryable-error}.js`, `src/index.js`, `src/sillytavern/connection-profiles.js`, `src/features/settings-panel/`, `src/features/public-api/`.
**Tests exécutés** : `tests/{bm25-scorer,hybrid-search,embedding-cache,sparse-vector-encoder,corpus-stats,embedding-usage,llm-provider-call,builtin-qdrant,query-embedding,content-vectorizer-core}.test.js` (431 tests passés, 0 échec) ; tests complémentaires cités : `query-embedding-retry`, `embedding-failure`, `builtin-embedding`.
**Docs** : `Doc/technical/hybrid-backend-comparison.md:78, 95-124, 151-153, 196`, `README.md:130-147, 331-340, 394-418, 427-470, 505-509, 938, 1204`.

## 7.10 Résumé factuel

- **Embeddings** : huit identifiants de fournisseurs, profils et route WebView/hôte selon la source ; dimension non imposée par l'application, cache LRU 256, lots et retries bornés. `transformers` fonctionne sur Standard mais échoue en 501 sur Qdrant/TauriTavern.
- **Recherche** : A1 (BM25 sur candidats), A2 (hybride client avec RRF ou pondération), A3 (Qdrant natif dense + sparse, RRF serveur, cosinus relu). Sur Standard, BM25 ne voit que les candidats ANN ; sur Qdrant, le sparse couvre la collection.
- **Re-rank** : la formule JS déterministe reste le chemin par défaut ; le re-rank natif Qdrant est opt-in et ne classe pas comme le JS.
- **Couche LLM** : fournisseurs manuels et profils, payload de profil en liste blanche, reasoning effort, JSON selon consommateur, classification d'erreurs et disjoncteur, files par connexion. Les retries d'insertion d'embeddings (4 tentatives + hedge) et les tours EventBase (3) sont deux niveaux distincts.
- **Coûts et clés** : compteurs d'embeddings sans USD, coûts LLM seulement si le fournisseur les renvoie, plafonds locaux sous Web Lock ; clés masquées côté client, copie locale du store d'extension sous TauriTavern (chiffrement non vérifié). Aucun appel réel n'a été fait dans cet audit.
- **Écarts README** : re-rank « en un seul appel » (deux appels client), hedge/file limités aux insertions, fournisseurs locaux (vLLM/Custom limités), `rrfK` non transmis seulement dans le transport intégré, `transformers` + Qdrant, HNSW non configuré.
- **Vérification** : 10 fichiers, 431 tests réussis. Les internes Qdrant, le plugin Similharity et les fournisseurs réels restent hors de portée.
