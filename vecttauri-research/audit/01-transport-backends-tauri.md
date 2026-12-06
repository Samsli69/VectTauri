# Audit 01 — Adaptation TauriTavern, Transport WebView, Backends Vectoriels, Clés & Embeddings

**Périmètre audité** : `/home/sam/Documents/VectTauri` (HEAD `026f7b39`) et `/home/sam/Documents/vecttauri-research/reports/VectTauri travaux décembre 2026.md`.
**Méthode** : Inspection statique complète du graphe d'imports, lecture du code source et de l'historique Git (`a30381b2`, `78354f06`, `02eb529e`, `d2d1c4a6..026f7b39`), exécution en lecture seule de 11 suites Vitest ciblées (**11 fichiers, 117/117 tests passés** en 694 ms).

> [!WARNING]
> **Constat majeur hors mocks unitaires** : si les 117 tests ciblés sur le transport, Standard, Qdrant Cloud, le cache d'embeddings et les diagnostics passent tous en environnement mocké, l'audit du graphe d'exécution réel révèle **4 défauts critiques/majeurs** invisibles dans les tests unitaires :
> 1. Les dossiers racine `core/`, `backends/`, `providers/`, `utils/` **ne sont pas du code mort** : 43 fichiers sur 45 sont toujours chargés en production via `src/features/vecttauri/`, `src/features/eventbase/`, `src/features/database-browser/` et `src/features/vector-backend/`, hors de portée d'`eslint.config.js`, de `knip.jsonc` et des règles d'architecture `.dependency-cruiser.cjs`. Pire, `eventbase-core-facts.js` passe par `backends/backend-manager.js` → `backends/qdrant.js` / `backends/standard.js` (versions pré-refactoring dépourvues des correctifs `7ff1d31b`, `de0d3630` et de `qdrantTarget`).
> 2. **Qdrant Cloud** (`7ff1d31b`) souffre d'un angle mort dans `checkQdrantBackend` (`infrastructure-checks.js:320-332`, qui envoie encore `apiKey: null` → 403), d'un indicateur de présence UI cassé au rechargement (`builtin-qdrant.js:1685-1690` ignore `builtin-credentials.js`), d'une migration de clé incomplète (`api-keys.js:362-374`) et du risque CORS/preflight WebView non résolu si l'hôte TauriTavern ne proxifie pas `fetch()`.
> 3. **Standard (`de0d3630`)** casse sur `getSavedHashes`, `queryMultipleCollections` et `purgeAllVectorIndexes` avec les sources client-side (`custom`, `electronhub`), perd les scores natifs si TauriTavern les place dans `metadata[i].score`, et impose à `Summarizer Injection` un scan séquentiel IPC de toute la collection (`handleList` jusqu'à 50 000 clés).
> 4. **Cache d'embeddings (`eb8e65c6`, `bca46cd8`)** : double mise en cache pour une même requête (`vector-api.js` + `builtin-embedding.js` sous deux clés d'endpoint différentes dans le même LRU de 256 entrées), `embeddingEndpointIdentity` ignore `embedding_ollama_url_override` / `embedding_vllm_url_override`, et le single-flight propage sans isolation une annulation ou erreur de lot d'un appelant A à un appelant B.

---

## 1. Documentation de l'architecture Tauri / Shim / Backends / Embeddings / Clés

### 1.1 Chaîne de démarrage et couche de transport WebView

Contrairement à VectFox amont qui s'appuie sur le plugin serveur Node **Similharity** (`/api/plugins/similharity/*`), TauriTavern exécute SillyTavern dans une WebView sans plugin Node externe. VectTauri remplace donc le plugin par un **transport HTTP in-WebView** :

```mermaid
flowchart LR
    Entry["index.js -> src/index.js"] --> Reg["src/features/vector-backend/backend-registry.js"]
    Reg -->|"if window.__TAURI_RUNNING__ === true"| Patch["installBuiltinSimilharityTransport() (builtin-transport.js)"]
    Patch -->|"fetch('/api/plugins/similharity/*')"| Shim["builtinFetch() (builtin-similharity.js)"]
    Patch -->|"Autres URLs (/api/vector/*, Qdrant, APIs)"| HostFetch["hostFetch() WebView / TauriTavern"]
    Shim -->|"Routes Qdrant + LoreBase"| BQ["handleBuiltinQdrant() (builtin-qdrant.js)"]
    Shim -->|"Routes Standard / Vectra"| NativeVec["/api/vector/* (Hôte Rust redb + candle)"]
    Shim -->|"Métadonnées chunks"| Store["builtin-store.js (api.extension.store)"]
    Shim -->|"Embeddings WebView"| BEmbed["embedTextsInWebView() (builtin-embedding.js)"]
    Shim -->|"Jev /systemone"| BDec["askDecisionsInWebView() (builtin-decisions.js)"]
    BQ -->|"REST direct (headers api-key)"| Qdrant["Qdrant Local / Qdrant Cloud"]
    BEmbed -->|"Cache LRU + single-flight"| Cache["embedding-cache.js"]
    BEmbed -->|"Clés locales / /api/secrets/find"| Creds["builtin-credentials.js"]
```

- **Point d'entrée** : `index.js` (racine) importe `./src/index.js`.
- **Interception `fetch`** (`src/features/vector-backend/backend-registry.js:20`, `builtin-transport.js:30-38`) : au chargement du registre, si `globalThis.window?.__TAURI_RUNNING__ === true`, `installBuiltinSimilharityTransport()` enveloppe `globalThis.fetch` et redirige toute URL de même origine commençant par `/api/plugins/similharity/` vers `builtinFetch(path, init)`. Toutes les autres requêtes (`/api/vector/*`, `/api/backends/*`, URLs Qdrant, fournisseurs d'embeddings) passent par `hostFetch`.
- **Sonde `/health`** (`src/shared/similharity-plugin.js`) : `checkPluginAvailable()` exécute une sonde unique mise en cache par session (`pluginAvailable`, `pluginHealth`) et lit `similharity_minimum_version` (`"4.0.0"`) dans `manifest.json`. En mode intégré, `builtin-similharity.js:893-901` répond `plugin: 'similharity-builtin'`, `version: '4.0.0'`, `backends: ['vectra', 'qdrant']`.
- **Stockage KV intégré** (`src/features/vector-backend/builtin-store.js`) :
  - `storeSetJson` / `storeGetJson` / `storeDeleteJson` / `storeListKeys` : résout `window.__TAURITAVERN__.api.extension.store` (global, préféré) ou `api.chat().store` (fallback), sinon `extension_settings.vecttauri.builtinStores`. Les composants de chemin sont encodés en `hex_<utf8_hex>` via `sanitizeStoreComponent` (`[A-Za-z0-9_.-]`, sans point initial) pour respecter la validation Rust `file_extension_store_repository.rs`.
  - `globalSetJson` / `globalGetJson` / `globalListKeys` (`__vecttauri_registry`) : stockés dans `extension_settings.vecttauri.builtinGlobal`.
- **Sérialisation des écritures** (`src/features/vector-backend/builtin-write-order.js`) : file d'attente par collection (`vectraWriteKey` / `qdrantWriteKey`) avec mécanisme `overtake` pour qu'un `delete`/`purge` dépasse et annule les `insert` en attente.

### 1.2 Backends vectoriels et ponts hérités

- **Couche `src/features/vector-backend/`** :
  - `backend-registry.js` : gère le cache LRU d'instances (`standard` → `StandardBackend`, `qdrant` → `QdrantBackend`), le TTL santé (60 s), l'invalidation sur erreur (`withHealthInvalidation`) et les métriques.
  - `standard.js` : utilise `/api/plugins/similharity/*` quand `this.pluginAvailable === true` (toujours vrai en TauriTavern) pour `insertVectorItems`, `queryCollection`, `deleteVectorItems`, `purgeVectorIndex`, `listChunks`, `getChunk`, `updateChunkMetadata`, `updateChunkText`, `getStats`. **Exceptions notables** : `getSavedHashes` (`/api/vector/list`), `queryMultipleCollections` hors profils `sendsKeyId` (`/api/vector/query-multi`) et `purgeAllVectorIndexes` (`/api/vector/purge-all`) appellent directement les routes natives `/api/vector/*` en contournant le shim.
  - `qdrant.js` & `builtin-qdrant.js` : routent toutes les opérations Qdrant (CRUD points, `qdrantTarget` multitenancy sur `vecttauri_main` via `content_type`, vecteurs denses + vecteurs creux `text_sparse` IDF, `/points/query` RRF et `formula` rerank Qdrant 1.13+, `change_number` sur `vecttauri_changes`, clés LoreBase sur `vecttauri_lorebase_keys`).
- **Couche héritée `core/` & `backends/` (encore active !)** :
  - `src/features/vecttauri/eventbase-core-facts.js` importe directement `backends/backend-manager.js` et `core/*`, ce qui réactive un deuxième gestionnaire de backends (`backends/standard.js`, `backends/qdrant.js`) et un deuxième module `core/api-keys.js` parallèles à `src/`.

### 1.3 Gestion des clés API et secrets

Deux mécanismes coexistent :
1. **Slots SillyTavern** (`src/shared/api-keys.js`, `src/features/settings-panel/api-key-boxes.js`) :
   - `OPENROUTER_KEY_BOX` → `SECRET_KEYS.OPENROUTER` (`api_key_openrouter`)
   - `VLLM_KEY_BOX` → `SECRET_KEYS.CUSTOM` (`api_key_custom`) + `SECRET_KEYS.VLLM` (`api_key_vllm`)
   - `QDRANT_KEY_BOX` → slot custom `'api_key_qdrant'` (`shouldReadSecretState: false`)
   - `secret_state` côté client masque ou omet ces clés (notamment `api_key_qdrant`, non présent dans `SECRET_KEYS`).
2. **Coffre local TauriTavern** (`src/features/vector-backend/builtin-credentials.js`) :
   - Namespace `__vecttauri_credentials` dans `api.extension.store` (`storeSetJson` / `storeGetJson`).
   - En TauriTavern (`__TAURI_RUNNING__ === true`), `saveKeyInSillyTavern` (`api-key-boxes.js:70`) et la boîte Jev (`jev-key-box.js:35`) appellent `rememberBuiltinKey(slot, value)`.
   - `resolveBuiltinKey(slot, { secretId, preferLocal })` lit d'abord le coffre local (ou `/api/secrets/find` en premier si `secretId` est fourni), puis bascule sur `/api/secrets/find` avec coupe-circuit `hostSecretsForbidden` dès le premier HTTP 403.
   - `resolveQdrantApiKey()` (`7ff1d31b`) appelle `resolveBuiltinKey(KEY_SLOTS.qdrant)` uniquement si `canKeepBuiltinKeys()` est vrai.

### 1.4 Pipeline d'embeddings, cache LRU et single-flight

- **Résolution côté client / WebView** (`src/features/vector-backend/vector-api.js`, `src/features/embedding/`, `src/features/vector-backend/builtin-embedding.js`) :
  - `vector-api.js:675` (`getQueryVector`) et `:718` (`searchCollectionsTogether`) encapsulent l'appel backend (`embedQuery` / `embedQueries` avec `embedWithOneRetry`, 1 retry après 1000 ms) dans `embeddingFromCacheOr` / `embeddingsFromCacheOr` (`embedding-cache.js`).
  - `builtin-embedding.js:204` (`embedTextsInWebView`) encapsule à son tour les appels HTTP directs WebView (`openrouter`, `ollama`, `vllm`, `llamacpp`, `koboldcpp`, `custom`, `electronhub`) dans `embeddingsFromCacheOr`.
  - **Cache LRU** (`embedding-cache.js`) : `EMBEDDING_CACHE_MAX_ENTRIES = 256`, clé `${provider}\0${model}\0${endpoint}\0${dimension}\0${sha256(trim(text))}`. Les requêtes concurrentes identiques partagent la même entrée dans `inFlight`.

---

## 2. Tableau de verdict par composant et commit

| Périmètre / Commit | Sujet | Verdict | Synthèse vérifiée |
|---|---|---|---|
| **Axe 1** — Architecture & dossiers racine (`a30381b2`) | Dossiers `core/`, `backends/`, `providers/`, `utils/` vs `src/` | ❌ Cassé / À reprendre | 43/45 fichiers racine sont encore chargés en runtime via `src/` (notamment `eventbase-core-facts.js`, `story-state.js`, `builtin-similharity.js`), hors couverture ESLint/Knip/depcruise. `backends/qdrant.js` & `backends/standard.js` cassent Core Facts sur Qdrant Cloud/multitenancy. |
| **Axe 2** — `de0d3630`, `8544a694` | Shim Similharity WebView & Backend Standard | ⚠️ Partiel / Sous conditions | La séparation client-side vs natif fonctionne sur le chemin simple `insert`/`query`, mais casse sur collections mixtes, `getSavedHashes`/`queryMultipleCollections`/`purgeAllVectorIndexes` (`custom`/`electronhub`), ignore `metadata[i].score`, et laisse un scan séquentiel IPC de 50 000 clés pour le récapitulatif sur Standard. |
| **Axe 2** — `ff9f35f2` | Filtre serveur du récapitulatif (`summarizer-injection.js`, `builtin-qdrant.js`) | ✅ Fonctionnel *(sur Qdrant)* / ⚠️ *(Standard non optimisé)* | Sur Qdrant, le filtre `source_window_end >= windowStart` avec élargissement exponentiel et fallback complet fonctionne et respecte la pagination. Sur Standard, le chemin retombe sur un `listChunks(50000)` complet. |
| **Axe 3** — `7ff1d31b`, `4ae84e9b` | Qdrant Local & Qdrant Cloud, clés & non-fuite | ⚠️ Partiel / Sous conditions | `QdrantBackend.initialize()` transmet bien la clé locale et `4ae84e9b` masque efficacement les secrets dans les erreurs/URLs. Mais `checkQdrantBackend` (`infrastructure-checks.js:325`) envoie `apiKey: null` → 403 en Diagnostics, `keyStatus()` ignore le coffre local (placeholder cassé après reload), `clearKeyBox` ne peut pas supprimer la clé Qdrant, `migrateLegacyApiKeys` n'écrit pas dans le coffre local, et le WebView reste exposé au CORS/CSP sur Qdrant Cloud sans proxy hôte. |
| **Axe 4** — `eb8e65c6`, `bca46cd8`, `f9cb8e00` | Pipeline d'embeddings, cache LRU & single-flight | ⚠️ Partiel / Sous conditions | Le LRU 256, la clé par SHA-256 + endpoint + modèle et le fallback sans cache (`f9cb8e00`) passent les tests. Failles : double mise en cache (`vector-api.js` + `builtin-embedding.js`), `embeddingEndpointIdentity` ignore les flags `*_url_override`, aucune isolation `AbortSignal` / erreur de lot dans le single-flight `inFlight`, pas d'invalidation lors des changements de modèle/URL/profil. |
| **Axe 5** — `e5471f22`, `d6a6e1df`, `59b6d231` | Diagnostics & messages UI | ⚠️ Partiel / Sous conditions | Les sondes `/health` et `/backend/init/vectra` sont alignées et la plupart des bandeaux sont réécrits. Restent : `checkQdrantBackend` cassé en Cloud (`apiKey: null`), `diagnostics-dialog.js:187,198` lit `qdrant_mode`/`qdrant_cloud_url` inexistants, 4 messages UI nomment encore le plugin à installer (`connection-rows.js:206`, `embedding-profile-core.js:64`, etc.), et 7 fautes `"Simiharit"`. |

---

## 3. Audit détaillé par axe

### Axe 1 — Architecture réelle vs dossiers racine (`core/`, `backends/`, `providers/`, `utils/`)

1. **Preuve de l'angle mort des outils qualité** :
   - `eslint.config.js:34` ne cible que `files: ['src/**/*.js']` (plus scripts et tests). Aucun fichier dans `core/`, `backends/`, `providers/`, `utils/` n'est linté.
   - `knip.jsonc:12` ne déclare que `"project": ["src/**/*.js!", ...]` et `"entry": ["index.js!", ...]`. Knip signale donc uniquement l'inutilisé dans `src/`, jamais les exports orphelins des 4 dossiers racine.
   - `.dependency-cruiser.cjs:18,37,45,52,59` applique `no-circular`, `host-layer-imports-only-itself`, `shared-not-to-features-or-bootstrap`, `feature-not-to-bootstrap`, `feature-to-feature-through-barrel` uniquement avec `from: { path: '^src/' }`. Un fichier `src/` qui importe `../../../core/*` ou `../../../backends/*` échappe aux règles de couches et réintroduit les imports SillyTavern directs (`../../../../extensions.js`, `../../../../../script.js`) présents dans 18 fichiers de `core/` et `backends/`.

2. **Cartographie exacte des 45 fichiers racine** (vérifiée par parcours complet du graphe d'imports depuis `src/` et `tests/`) :
   - **43 fichiers sont atteints à l'exécution (`RUNTIME`) depuis `src/`** :
     - `src/features/vecttauri/eventbase-core-facts.js:18-23` importe `backends/backend-manager.js`, `core/collection-ids.js`, `core/eventbase-pins.js`, `core/eventbase-injection.js`, `core/core-facts-cache.js`, `core/log.js`. Par transitivité (`core/eventbase-pins.js` → `core/collection-metadata.js` → `core/collection-loader.js` → `core/core-vector-api.js` → `providers/webllm.js`, `utils/async-utils.js`, `utils/similharity-url.js`, et `backends/backend-manager.js` → `backends/standard.js`, `backends/qdrant.js`, `core/api-keys.js`, `core/sparse-vector-encoder.js`, `core/tokenizer-lock.js`, etc.), cela charge **quasi toute l'ancienne architecture pré-rebase** en mémoire en parallèle de `src/` !
     - `src/features/vecttauri/story-state.js:33-42` importe `core/constants.js`, `core/feature-gate.js`, `core/model-config-notifier.js`, `core/prompts-i18n.js`, `core/text-cleaning.js`, `utils/string-utils.js`.
     - `src/features/vecttauri/retrieval-inspector.js:7-8` importe `utils/string-utils.js` et `core/retrieval-trace.js`.
     - `src/features/eventbase/eventbase-retrieval.js:26` importe `core/retrieval-trace.js`.
     - `src/features/eventbase/eventbase-reply.js:36-37` importe `core/eventbase-injection.js` et `core/constants.js` (`CORE_FACTS_PROMPT_TAG = '3_vecttauri_corefacts'`, alors que `src/shared/constants.js:17-24` définit `EXTENSION_PROMPT_TAG = '3_vectfox'`, `EVENTBASE_PROMPT_TAG = '3_vectfox_eventbase'`, `SUMMARIZER_PROMPT_TAG = '3_vectfox_summarizer'`).
     - `src/features/database-browser/chunk-visualizer.js:23` importe `core/eventbase-pins.js`.
     - `src/features/vector-backend/builtin-similharity.js:18` importe `core/keyword-boost.js` (qui entraîne `core/bm25-scorer.js`, `core/language-modes.js`, `core/script-segmentation.js`, `core/stop-words.js`, `core/vendor/tiny-segmenter-0.2.0.js`, `core/log.js`).
     - `src/features/vector-backend/builtin-embedding.js:12` importe `core/embeddings-openai.js` (qui entraîne `core/log.js`).
   - **2 fichiers sont complètement orphelins (`ORPHAN`)** : `core/llm-provider-call.js` et `core/vendor/jieba/jieba_rs_wasm.js` (doublon de `src/vendor/jieba/jieba_rs_wasm.js`, ce dernier étant le seul utilisé par `src/features/keyword-search/`).

3. **Impact concret en production** :
   - Dès qu'un événement EventBase est épinglé (**Core Facts**), `eventbase-core-facts.js:59-63` appelle `backends/backend-manager.js` → `backends/qdrant.js` ou `backends/standard.js`.
   - `backends/qdrant.js:136-139` utilise `core/api-keys.js::getQdrantApiKey(settings)` (qui lit `settings?.qdrant_api_key`, supprimé au démarrage par `migrateLegacyApiKeys()`), n'a pas le correctif `7ff1d31b`, et envoie `apiKey: null` → **HTTP 403 sur Qdrant Cloud**. De plus, `backends/qdrant.js:711-725` (`listChunks`) ignore `qdrantTarget()` / `qdrant_multitenancy` et n'envoie aucun filtre `content_type`.
   - `backends/standard.js` n'a ni `de0d3630`, ni `embeddingProfileRequestFields`, et `backends/backend-manager.js` maintient un cache d'instances et de métriques (`backendMetrics`) séparé de `src/features/vector-backend/backend-registry.js`.

---

### Axe 2 — Shim Similharity WebView, Backend Standard (`de0d3630`, `8544a694`) & Récapitulatif (`ff9f35f2`)

#### Vérification du flux `StandardBackend` + `builtin-similharity.js`

- **`handleInsert` (`builtin-similharity.js:187-244`)** :
  - Sérialise par collection via `writeOrder.queueWrite(vectraWriteKey(collectionId), ...)` avec déduplication `itemsStillToWrite`.
  - Pour `CLIENT_SIDE_SOURCES` (`['electronhub', 'custom']`), `skipNativeInsert = true` : `resolveItemsWithVectors` (`builtin-embedding.js:335-349`) calcule les vecteurs manquants dans la WebView et les stocke **avec leur vecteur** dans `chunkmeta::<collectionId>` via `builtin-store.js`. Aucun appel à `/api/vector/insert` n'est effectué.
  - Pour tous les autres providers (`transformers`, `ollama`, `vllm`, `llamacpp`, `koboldcpp`, `openrouter`), `skipNativeInsert = false` : appelle `nativeVector('insert', ...)` (`/api/vector/insert`, stockage redb hôte Tauri) **sans vecteur** (`{ hash, text, index }`), puis enregistre uniquement les métadonnées/texte (sans `vector`) dans `chunkmeta::<collectionId>`. Note : `nativeVector` gère correctement les réponses `200 OK` à corps vide de TauriTavern (`if (!raw.trim()) return {};`).

- **`handleQuery`, calcul cosinus et boost BM25 (`builtin-similharity.js:313-428`, `standard.js:475-561`)** :
  - `standard.js:475` (`embedQuery`) retourne `null` si `!CLIENT_SIDE_SOURCES.includes(embedding_provider)`. `standard.js:524-527` envoie toujours `searchText` et n'ajoute `queryVector` que pour `CLIENT_SIDE_SOURCES`.
  - Dans `handleQuery`, si `denseVector && hasStoredVectors` (`records.some(rec => Array.isArray(rec.vector) && rec.vector.length > 0)`), le shim calcule `cosine(denseVector, rec.vector)` en JS puis applique `applyKeywordBoosts(results, queryText, topK)` (`core/keyword-boost.js:1107`).
  - Sinon si `searchText` est fourni, il appelle `nativeVector('query', { ..., topK: getOverfetchAmount(topK), threshold })` puis joint par `hash` les enregistrements `chunkmeta::<collectionId>`, applique `applyKeywordBoosts` et tronque à `topK`.

- **Défauts identifiés hors mocks unitaires dans TauriTavern** :
  1. **Collections mixtes (avec et sans vecteurs dans `chunkmeta::*`)** :
     - `hasStoredVectors = records.some(...)` (`builtin-similharity.js:341`) est un booléen global à la collection. Si l'utilisateur a inséré des chunks en mode `custom` (vecteurs en KV) puis d'autres en mode `transformers`/`ollama` (vecteurs en redb uniquement), une requête `custom` ignore silencieusement tous les chunks sans `rec.vector` (`builtin-similharity.js:351`), tandis qu'une requête `transformers` (`denseVector === null`) passe par `nativeVector('query')` qui ignore tous les chunks `custom` (absents de redb). Aucune fusion ni recherche hybride des deux sous-ensembles n'existe.
  2. **Perte des scores natifs si l'hôte les renvoie dans `metadata[i].score`** :
     - Dans `builtin-similharity.js:385-391`, le score explicite n'est lu que sur `raw.score` ou `native.scores[i]`, **jamais sur `nativeMeta[i]?.score`**. Or le contrat SillyTavern standard (voir `standard.js:597-605`) place fréquemment `score` dans `data.metadata[i].score`. Si l'hôte TauriTavern renvoie `{ hashes: [...], metadata: [{ score: 0.82, ... }] }` sans `data.scores`, le shim bascule à tort en `usedSyntheticScores = true` avec des scores synthétiques de rang (`1 - i/N * 0.5`), ce qui fausse `score_threshold` et le re-ranking EventBase en aval.
  3. **Routes `standard.js` qui contournent le shim et cassent `custom` / `electronhub`** :
     - `StandardBackend.getSavedHashes` (`standard.js:174-202`) appelle directement `/api/vector/list`. Comme `electronhub` et `custom` ne écrivent jamais dans `/api/vector/insert` (`skipNativeInsert = true`), `/api/vector/list` renvoie `[]` à chaque fois → re-vectorisation en boucle / perte de déduplication.
     - `StandardBackend.queryMultipleCollections` (`standard.js:613-661`) appelle `/api/vector/query-multi` dès que `sendsKeyId` est faux (donc pour `electronhub`, `openrouter`, `ollama`, `transformers`, et `custom` hors profil). Sur `electronhub`/`custom` (non profil), `/api/vector/query-multi` ne voit rien dans redb ; s'il répond HTTP 200 `{}` le fallback individuel (ligne 640) ne s'exécute pas → **0 résultat**. Même sur `transformers`/`ollama`, `/api/vector/query-multi` court-circuite `chunkmeta::*` (perte des métadonnées EventBase et du boost BM25).
     - `StandardBackend.purgeAllVectorIndexes` (`standard.js:825-835`) appelle `/api/vector/purge-all` au lieu de `/api/plugins/similharity/purge-all`, laissant tous les namespaces `chunkmeta::*` et `__vecttauri_registry` orphelins dans le store TauriTavern.
  4. **Provider `transformers` + `embedQuery` dans `QdrantBackend` et `Test connection`** :
     - Sur Qdrant (`qdrant.js:799`) ou le bouton **Test connection** d'Embedding (`connection-rows.js:204`), `embedQuery` appelle `/api/plugins/similharity/get-embedding` qui échoue en **501** pour `transformers` (`canEmbedInWebView('transformers') === false` dans `builtin-embedding.js:20`). C'est attendu pour Qdrant + `transformers` si on n'a pas de vecteur pré-calculé, mais sur Standard (`standard.js:477`) `embedQuery` retourne `null`, ce qui fait que le bouton **Test connection** de la page Core (`connection-rows.js:205-206`) affiche à tort l'erreur *"Install Similharity, then reload"* quand on utilise `transformers` sur Standard !
  5. **Provider WebLLM** :
     - WebLLM a été retiré des options en VectFox 4.0 (`src/app/settings-migration-retired-settings.js:39` supprime `webllm_model`). L'ancien `providers/webllm.js` n'est atteint que transitivement via le code hérité `core/core-vector-api.js`.
  6. **Pagination et coût IPC du récapitulatif (`ff9f35f2`)** :
     - Sur Qdrant, `summarizer-injection.js:384-441` interroge `/api/plugins/similharity/chunks/list` avec `{ filter: { must: [{ key: 'source_window_end', range: { gte: windowStart } }] }, scrollLimit: 500 }`, élargit `span` tant que le nombre d'événements `< count`, et `builtin-qdrant.js:695-742` (`listItemsPage`) pagine efficacement les scrolls et ne lance `/points/count` que si `hasMore` est vrai.
     - **Limite sur Standard** : `summarizer-injection.js:421` n'active ce filtre que pour `backendName === 'qdrant'`. Sur **Standard**, il retombe systématiquement sur `backendInstance.listChunks(..., { limit: 50000 })`, qui appelle `handleList` (`builtin-similharity.js:262-277`) : `storeListKeys` + boucle séquentielle `await storeGetJson(ns, hash)` pour chaque chunk (1 appel IPC Tauri par chunk à chaque réponse RP !).
     - **Limite sur petites collections Qdrant** : si une collection Qdrant a `tip > 500` mais moins de `count` (15) événements au total, `fetchSummarizerItems` exécute la boucle `windowStart` jusqu'à `0` puis retombe tout de même sur un `listChunks(50000)` complet.

---

### Axe 3 — Qdrant Local & Qdrant Cloud (`7ff1d31b`, `4ae84e9b`)

1. **Résolution et persistance des secrets (`7ff1d31b`)** :
   - `QdrantBackend.initialize` (`src/features/vector-backend/qdrant.js:179-186`) lit désormais `await resolveQdrantApiKey()` (`builtin-credentials.js:153-156` → `KEY_SLOTS.qdrant = 'api_key_qdrant'`) et passe `apiKey` dans la config envoyée à `/api/plugins/similharity/backend/init/qdrant`. Le log masque la clé (`apiKey: '[key stored]'`).
   - **Angle mort 1 — `checkQdrantBackend` en Diagnostics (`infrastructure-checks.js:320-332`)** : envoie encore explicitement `apiKey: null` à `/backend/init/qdrant`, ce qui provoque systématiquement une erreur `403` (*"Qdrant Cloud needs its API key..."*) dans Diagnostics même quand la clé est enregistrée et que Qdrant Cloud fonctionne.
   - **Angle mort 2 — `keyStatus()` dans `builtin-qdrant.js:1685-1690`** : ne lit que `secret_state?.api_key_qdrant`, alors que SillyTavern filtre les slots hors `SECRET_KEYS` côté client (`api-keys.js:60`). Après rechargement de page en TauriTavern, `fetchQdrantApiKeyPresence()` (`settings-panel.js:1104`) reçoit `{ set: false }` et réaffiche le placeholder `"Your Qdrant Cloud API key"` au lieu de `"Key saved"`, bien que la clé soit présente dans `__vecttauri_credentials`.
   - **Angle mort 3 — Suppression & migration** : `clearKeyBox` (`api-key-boxes.js:133-138`) s'appuie sur `secret_state?.[slot]` pour détecter si une clé existe ; pour `api_key_qdrant`, `keyInUse()` vaut toujours `null` et n'appelle donc jamais `forgetBuiltinKey`. De même, `migrateLegacyApiKeys` (`api-keys.js:362-374`) migre `settings.qdrant_api_key` uniquement vers `writeSecret('api_key_qdrant', ...)` sans appeler `rememberBuiltinKey(KEY_SLOTS.qdrant, ...)`.
   - **Angle mort 4 — `backends/qdrant.js` hérité** : utilisé par `eventbase-core-facts.js`, il n'a pas `7ff1d31b` et échoue en 403 sur Qdrant Cloud.

2. **CORS, Preflight, En-têtes et CSP en WebView Tauri** :
   - `builtin-qdrant.js:149-175` effectue des `fetch(`${baseUrl}${endpoint}`, { method, headers, redirect: 'error' })` directement depuis la WebView avec `'Content-Type': 'application/json'` et `'api-key': apiKey`.
   - Sauf si TauriTavern remplace au préalable `window.fetch` par un routeur Rust/`plugin-http` contournant les restrictions navigateur (ce qui n'est pas garanti pour toutes les URLs externes et n'est pas géré dans VectTauri), toute requête vers **Qdrant Cloud** (`https://*.cloud.qdrant.io:6333`) ou un Qdrant local sur un autre port est **cross-origin** :
     - Les en-têtes `api-key` et `Content-Type: application/json` déclenchent systématiquement un preflight `OPTIONS` CORS. Qdrant Cloud et la configuration par défaut de Qdrant Local (`service.enable_cors: true` est actif par défaut sur Qdrant récent mais peut être restreint/désactivé par proxy ou pare-feu) doivent autoriser l'origine WebView (`tauri://localhost` / `http://tauri.localhost` / `http://127.0.0.1:*`) et l'en-tête `api-key`.
     - La CSP Tauri (`connect-src` dans `tauri.conf.json`) peut bloquer les connexions HTTPS arbitraires si le domaine `*.cloud.qdrant.io` n'est pas autorisé ou si `fetch` n'est pas proxifié par l'hôte Rust.
     - `builtin-qdrant.js:272` passe `extraHeaders: { 'accept-encoding': 'identity' }` dans `diffPayloadIndexes` : `Accept-Encoding` est un *forbidden header name* dans la spécification Fetch des navigateurs (silencieusement ignoré par le moteur WebView).

3. **Non-fuite des clés (`4ae84e9b`)** :
   - `redactKeyMaterial`, `serverFailureText` (`builtin-safety.js`), `storedUrl` (`diagnostics-dialog-core.js:146`) et la rédaction dans `connection-profile-core.js:173` / `settings-panel.js:645` empêchent la fuite de clés dans les toasts, logs et rapports.
   - Bug connexe introduit/conservé dans `4ae84e9b` (`diagnostics-dialog.js:187,198`) : le rapport lit `settings.qdrant_mode` et `settings.qdrant_cloud_url` (clés inexistantes dans `defaultSettings`, qui utilise `qdrant_use_cloud`, `qdrant_url`, `qdrant_host`, `qdrant_port`).

---

### Axe 4 — Pipeline d'embeddings, Cache LRU & Single-Flight (`eb8e65c6`, `bca46cd8`, `f9cb8e00`)

1. **Clé de cache et cohérence des identifiants** :
   - `embeddingCacheKey(provider, model, dimension, textHash, endpoint)` (`embedding-cache.js:54-56`) inclut bien fournisseur, modèle, endpoint, dimension et SHA-256 du texte trimmé (`hashEmbeddingText`). Si `crypto.subtle` est indisponible (HTTP non sécurisé), `hashEmbeddingText` renvoie `''` et le cache est contourné sans risque de collision.
   - Si le modèle d'un profil ne peut pas être lu, `embeddingIdentity` (`vector-api.js:664-673`, `f9cb8e00`) retourne `null` et contourne le cache.
   - **Défaut 1 — Double mise en cache (`vector-api.js` + `builtin-embedding.js`)** : pour un fournisseur WebView (`openrouter`, `ollama`, `vllm`, `custom`, etc.), `getQueryVector` (`vector-api.js:678`) met le vecteur en cache avec `endpoint = embeddingEndpointIdentity(settings)` (ex. `'openrouter'`), puis `backend.embedQuery` → `/api/plugins/similharity/get-embedding` → `embedTextsInWebView` (`builtin-embedding.js:216`) met en cache **le même vecteur** une seconde fois dans la **même** `Map` LRU `vectors` avec `endpoint = webViewEmbeddingEndpoint(body)` (ex. `'https://openrouter.ai/api/v1/embeddings'`), gaspillant 2 slots sur 256 par requête.
   - **Défaut 2 — `embeddingEndpointIdentity` ignore les cases `*_url_override` (`vector-api.js:643-655`)** : lit directement `settings.embedding_ollama_url` et `settings.embedding_vllm_url` sans vérifier `settings.embedding_ollama_url_override` / `settings.embedding_vllm_url_override`, contrairement à `resolveProviderApiUrl` (`providers.js:281-290`). Si l'override est désactivé et que l'utilisateur change l'URL dans les paramètres Text Completion de SillyTavern, la clé de cache reste figée sur l'ancienne valeur (ou `''`).

2. **Invalidation au changement de profil/fournisseur** :
   - `settings-panel.js:2070` appelle `clearEmbeddingCache()` uniquement dans `onEmbeddingProviderChange` (changement de type de fournisseur dans le menu déroulant).
   - Changer de **modèle** (`embedding_ollama_model`, `embedding_vllm_model`, `embedding_openrouter_model`) ou d'**URL** produit une nouvelle clé de cache (sauf le bug `*_url_override` ci-dessus). En revanche, modifier l'URL ou le modèle *à l'intérieur* d'un profil de connexion SillyTavern conserve le même `embedding_connection_profile_id` : si le modèle ne change pas de nom mais que l'URL du profil change, `embeddingEndpointIdentity` reste identique (`profileId`) et peut servir un vecteur de l'ancien serveur.
   - De plus, `clearEmbeddingCache()` (`embedding-cache.js:111`) exécute `inFlight.clear()` : si une requête antérieure termine après un nouveau `embeddingsFromCacheOr` portant sur la même clé, son bloc `finally` (ligne 183) exécute `inFlight.delete(key)` sans vérifier l'identité de la promesse et supprime la nouvelle entrée `inFlight`.

3. **Comportement batch vs unitaire et partage single-flight (`AbortSignal` & erreurs)** :
   - `embeddingsFromCacheOr` (`embedding-cache.js:139-188`) déduplique correctement les textes trimmés identiques au sein d'un lot et entre lots concurrents.
   - **Défaut 3 — Absence de gestion d'`AbortSignal` et couplage d'erreurs sur `inFlight`** :
     - Ni `embeddingsFromCacheOr` ni `getQueryVector` ne prennent d'`AbortSignal`. Si un appelant A fournit une fonction `embedMissing` liée à un `AbortSignal` (ex. bouton Stop lors d'une vectorisation de lot ou annulation d'une requête) et qu'un appelant B rejoint le même texte dans `inFlight` (ligne 154-155), l'annulation de A rejette la promesse partagée pour B avec `AbortError`.
     - Plus généralement, si un appelant A lance un **lot** `['A', 'B']` et échoue à cause de `'A'` (ex. HTTP 400 token limit sur `'A'`, ou erreur réseau transitoire), `for (const flight of flights.values()) flight.reject(error)` (ligne 181) rejette aussi le vol de `'B'` attendu par un appelant B unitaire (tandis que `inFlight.delete` en `finally` permet heureusement à un appelant C ultérieur de retenter).
     - Inversement, `runBoundedRetrieval` (`bounded-retrieval.js:48-60`) applique un `Promise.race` sans `AbortController` : lorsque le timeout de récupération (15 s) expire, `getQueryVector` / `embedWithOneRetry` continue en arrière-plan et peut même attendre 1000 ms et lancer un 2e essai réseau après dépassement du budget.

---

### Axe 5 — Diagnostics & messages UI (`e5471f22`, `d6a6e1df`, `59b6d231`)

- **Ce qui est réparé** : `checkServerPlugin()` (`infrastructure-checks.js:157-174`) et `checkPluginEndpoints()` (`:180-250`) sondent `/api/plugins/similharity/health` et `/backend/init/vectra` (au lieu du 404 `/backend/health/vectra`). Les notices de `core-page-markup.js`, `settings-panel.js`, `database-browser-markup.js` et `network-startup.js` ne proposent plus de lien d'installation de plugin serveur.
- **Ce qui reste cassé ou incohérent** :
  1. `infrastructure-checks.js:325` (`checkQdrantBackend`) envoie `apiKey: null` → faux échec 403 sur Qdrant Cloud.
  2. `diagnostics-dialog.js:187,198` affiche `qdrant_mode` et `qdrant_cloud_url` (inexistants) au lieu de `qdrant_use_cloud` / `qdrant_url` / `qdrant_host:qdrant_port`.
  3. `connection-rows.js:206` : le bouton *Test connection* d'Embedding échoue avec *"Install Similharity, then reload."* lorsque `backend.embedQuery` renvoie `null` (ex. `transformers` sur Standard).
  4. `embedding-profile-core.js:64`, `diagnostics-dialog-markup.js:86`, `diagnostics-dialog-core.js:99`, `diagnostics-runner.js:71` affichent encore *"Install Similharity"* ou *"Not installed"* si la sonde échoue.
  5. Faute de frappe `"Simiharit"` (au lieu de `"Similharity"`) dans `network-startup.js:68,70,78,80`, `production-tests.js:126,194` et `database-browser-markup.js:101`.

---

## 4. Fiches précises de reprise

### Fiche 01 — [CRITIQUE] Débrancher `core/`, `backends/`, `providers/`, `utils/` encore importés par `src/`
- **Fichiers & lignes** :
  - `src/features/vecttauri/eventbase-core-facts.js:18-23`
  - `src/features/vecttauri/story-state.js:33-42`
  - `src/features/vecttauri/retrieval-inspector.js:7-8`
  - `src/features/eventbase/eventbase-retrieval.js:26`
  - `src/features/eventbase/eventbase-reply.js:36-37`
  - `src/features/database-browser/chunk-visualizer.js:23`
  - `src/features/vector-backend/builtin-similharity.js:18`
  - `src/features/vector-backend/builtin-embedding.js:12`
- **Cause** : Le nettoyage `a30381b2` n'a supprimé que les fichiers racine non atteints à l'époque, laissant 43 fichiers racine actifs hors ESLint/Knip/depcruise. `eventbase-core-facts.js` appelle `backends/backend-manager.js` → `backends/qdrant.js` (sans `7ff1d31b`, sans `qdrantTarget`) et `backends/standard.js` (sans `de0d3630`), et `eventbase-reply.js:37` importe `CORE_FACTS_PROMPT_TAG` depuis `core/constants.js` (`'3_vecttauri_corefacts'`).
- **Correctif recommandé** : Migrer ces 8 fichiers `src/` sur les modules homologues de `src/features/*` et `src/shared/*` (ou déplacer `core/eventbase-pins.js`, `core/core-facts-cache.js`, `core/retrieval-trace.js`, `core/keyword-boost.js`, `core/bm25-scorer.js`, `core/embeddings-openai.js`, `utils/string-utils.js` dans `src/`), unifier `CORE_FACTS_PROMPT_TAG` / `STORY_STATE_PROMPT_TAG` dans `src/shared/constants.js`, puis supprimer `core/`, `backends/`, `providers/` et `utils/`.

### Fiche 02 — [CRITIQUE] `checkQdrantBackend` envoie `apiKey: null` sur Qdrant Cloud
- **Fichier & lignes** : `src/features/diagnostics/infrastructure-checks.js:320-332`
- **Cause** : `checkQdrantBackend` construit `initConfig` avec `apiKey: null`, contournant `QdrantBackend.initialize()` / `resolveQdrantApiKey()` (`7ff1d31b`). `builtin-qdrant.js:331` rejette donc l'init en HTTP 403.
- **Correctif recommandé** : Soit appeler `await initializeBackend('qdrant', settings)` / `resolveQdrantApiKey()` (exposé via `features/vector-backend/index.js`) avant `/backend/init/qdrant`, soit permettre à `builtin-qdrant.js::initialize()` de résoudre `resolveQdrantApiKey()` en fallback lorsque `cloudUrl && !config.apiKey` en mode `canKeepBuiltinKeys()`.

### Fiche 03 — [MAJEUR] Persistance UI, suppression et migration de la clé Qdrant Cloud
- **Fichiers & lignes** :
  - `src/features/vector-backend/builtin-qdrant.js:1685-1690` (`keyStatus`)
  - `src/features/settings-panel/api-key-boxes.js:133-151` (`clearKeyBox`)
  - `src/shared/api-keys.js:362-374` (`migrateLegacyApiKeys`)
- **Cause** : `keyStatus()` ne lit que `secret_state?.api_key_qdrant` (toujours `undefined` au rechargement) et ignore le coffre local `__vecttauri_credentials`. `clearKeyBox` croit donc qu'aucune clé n'est enregistrée et n'appelle jamais `forgetBuiltinKey`. `migrateLegacyApiKeys` n'appelle pas `rememberBuiltinKey` lors de la migration de `qdrant_api_key`.
- **Correctif recommandé** : Faire interroger `hasBuiltinKey(KEY_SLOTS.qdrant)` par `keyStatus()`, adapter `clearKeyBox` lorsque `shouldReadSecretState === false` pour vérifier et purger `hasBuiltinKey` / `forgetBuiltinKey`, et appeler `rememberBuiltinKey(KEY_SLOTS.qdrant, qdrantValue)` dans `migrateLegacyApiKeys`.

### Fiche 04 — [MAJEUR] Risque CORS / Preflight & CSP pour Qdrant Cloud (et Local cross-origin)
- **Fichier & lignes** : `src/features/vector-backend/builtin-qdrant.js:149-175, 272`
- **Cause** : Appels directs `globalThis.fetch` depuis la WebView avec `headers['api-key']` et `Content-Type: application/json` (déclenchant un preflight `OPTIONS`) et `accept-encoding: identity` (interdit par Fetch). Sans proxy `fetch` côté hôte TauriTavern ou whitelist CORS/CSP explicite, Qdrant Cloud est bloqué par la WebView.
- **Correctif recommandé** : Vérifier en runtime TauriTavern si le routeur `fetch` hôte proxifie les requêtes HTTPS externes via Rust (`plugin-http`) ; sinon, ajouter un adaptateur de transport vers l'API HTTP native Tauri (`window.__TAURI__` / `__TAURITAVERN__`) pour `builtin-qdrant.js` (et `builtin-embedding.js` / `builtin-decisions.js`), et supprimer `accept-encoding: identity`.

### Fiche 05 — [MAJEUR] Standard (`de0d3630`) : routes contournant le shim, scores natifs & collections mixtes
- **Fichiers & lignes** :
  - `src/features/vector-backend/standard.js:174-202` (`getSavedHashes`), `613-661` (`queryMultipleCollections`), `825-835` (`purgeAllVectorIndexes`)
  - `src/features/vector-backend/builtin-similharity.js:341-363, 385-391` (`handleQuery`)
- **Cause** :
  1. `getSavedHashes`, `queryMultipleCollections` (hors `sendsKeyId`) et `purgeAllVectorIndexes` appellent `/api/vector/*` directement : les collections `custom`/`electronhub` (jamais insérées dans `/api/vector/insert`) retournent `[]`/`{}` et les métadonnées `chunkmeta::*` ne sont pas purgées.
  2. `handleQuery` (`builtin-similharity.js:387`) ne lit pas `nativeMeta[i]?.score`, risquant de basculer en scores synthétiques si TauriTavern suit le schéma SillyTavern `{ hashes, metadata: [{ score }] }`.
  3. Dans une collection mixte (chunks avec et sans `rec.vector`), `hasStoredVectors` fait ignorer l'une des deux moitiés selon la présence de `queryVector`.
- **Correctif recommandé** : Router `getSavedHashes` (via `/chunks/list`), `queryMultipleCollections` (via `queryCollection` par collection quand `this.pluginAvailable`) et `purgeAllVectorIndexes` (via `/purge-all`) à travers le shim ; lire `nativeMeta[i]?.score` en `handleQuery` ; et sur collections mixtes, combiner recherche native pour les sans-vecteurs + cosinus local pour les avec-vecteurs (ou interdire/avertir au changement de provider).

### Fiche 06 — [MAJEUR] Récapitulatif (`ff9f35f2`) lent sur Standard et cache embeddings doublé / non isolé
- **Fichiers & lignes** :
  - `src/features/eventbase/summarizer-injection.js:420-441`
  - `src/features/vector-backend/vector-api.js:643-655, 675-683`
  - `src/features/vector-backend/builtin-embedding.js:190-221`
  - `src/features/vector-backend/embedding-cache.js:107-113, 139-188`
- **Cause** :
  1. Sur Standard, `fetchSummarizerItems` lit jusqu'à 50 000 clés séquentiellement via IPC `storeGetJson`.
  2. `getQueryVector` et `embedTextsInWebView` écrivent deux entrées distinctes par requête dans le même LRU de 256 (`endpoint` logique vs URL complète).
  3. `embeddingEndpointIdentity` ignore `embedding_ollama_url_override` / `embedding_vllm_url_override`.
  4. Le single-flight `inFlight` propage l'annulation/erreur de lot d'un appelant A à B et peut être supprimé à tort par un `finally` après `clearEmbeddingCache()`.
- **Correctif recommandé** : Ajouter un filtre/index léger ou tri par `source_window_end` dans `builtin-similharity.js::handleList` (ou cache mémoire des métadonnées par collection) ; éviter le double-cache en partageant l'endpoint normalisé ou en désactivant le second cache quand `vector-api.js` a déjà mis en cache ; utiliser `resolveProviderApiUrl` (hors exception profil) pour `embeddingEndpointIdentity` ; ne supprimer `inFlight` dans `finally` que si `inFlight.get(k) === flight.promise`, et découpler les lots par texte ou isoler les signaux `AbortSignal` par appelant.

### Fiche 07 — [MINEUR] Diagnostics & messages UI résiduels
- **Fichiers & lignes** :
  - `src/features/diagnostics/diagnostics-dialog.js:187,198` (`qdrant_mode`, `qdrant_cloud_url` inexistants)
  - `src/features/settings-panel/connection-rows.js:205-206` (message `"Install Similharity"` quand `embedQuery` renvoie `null` sur Standard + `transformers`)
  - `src/features/embedding/embedding-profile-core.js:64`, `src/features/diagnostics/diagnostics-dialog-markup.js:86`, `src/features/diagnostics/diagnostics-dialog-core.js:99`, `src/features/diagnostics/diagnostics-runner.js:71`
  - `src/app/network-startup.js:68,70,78,80`, `src/features/diagnostics/production-tests.js:126,194`, `src/features/database-browser/database-browser-markup.js:101` (faute `"Simiharit"`)
- **Correctif recommandé** : Corriger `qdrant_use_cloud` / `qdrant_url` / `qdrant_host:qdrant_port` dans `diagnostics-dialog.js`, adapter `testEmbeddingConnection` pour `transformers` sur Standard (tester via `/api/vector/query` ou indiquer que le provider s'exécute côté hôte), remplacer les dernières chaînes `"Install Similharity"` / `"Not installed"` par le wording transport intégré et corriger `"Simiharit"` → `"Similharity"`.
