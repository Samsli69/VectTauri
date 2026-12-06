# Documentation complète, audit de fonctionnement et roadmap RP — VectTauri

> [!IMPORTANT]
> **Périmètre de référence** : Ce document couvre le dépôt `/home/sam/Documents/VectTauri` à l'état exact de `HEAD` ([`026f7b39`](file:///home/sam/Documents/VectTauri)) au 4 décembre 2026, croisé avec le [README du dépôt](file:///home/sam/Documents/VectTauri/README.md), le [rapport de travaux d'OpenCode](file:///home/sam/Documents/vecttauri-research/reports/VectTauri%20travaux%20d%C3%A9cembre%202026.md) et les trois rapports d'audit validés ([Audit 01 — Transport, Backends & Clés](file:///home/sam/Documents/vecttauri-research/audit/01-transport-backends-tauri.md), [Audit 02 — Moteur mémoire RP & Optimisations](file:///home/sam/Documents/vecttauri-research/audit/02-moteur-memoire-rp-et-optimisations.md), [Audit 03 — Recherche RP & Axes d'amélioration](file:///home/sam/Documents/vecttauri-research/audit/03-recherche-rp-et-axes-amelioration.md)).

## Sommaire

- [1. Synthèse exécutive](#1-synthèse-exécutive)
- [2. Documentation complète de l'architecture et de l'existant](#2-documentation-complète-de-larchitecture-et-de-lexistant)
  - [2.1 Architecture en couches et dette de refactorisation](#21-architecture-en-couches-et-dette-de-refactorisation)
  - [2.2 Cycle de vie d'un message RP](#22-cycle-de-vie-dun-message-rp)
  - [2.3 Transport Similharity WebView, hôte Tauri (`redb`) et Qdrant](#23-transport-similharity-webview-hôte-tauri-redb-et-qdrant)
  - [2.4 Gestion des clés API et secrets dans le WebView](#24-gestion-des-clés-api-et-secrets-dans-le-webview)
  - [2.5 Pipeline d'embeddings, cache LRU et single-flight](#25-pipeline-dembeddings-cache-lru-et-single-flight)
  - [2.6 Documentation fonctionnelle et technique par module](#26-documentation-fonctionnelle-et-technique-par-module)
- [3. Audit de fonctionnement détaillé (« Ça marche ou pas ? »)](#3-audit-de-fonctionnement-détaillé--ça-marche-ou-pas--)
  - [3.1 Bilan de l'adaptation TauriTavern et des dossiers racine hérités](#31-bilan-de-ladaptation-tauritavern-et-des-dossiers-racine-hérités)
  - [3.2 Audit des 22 commits d'OpenCode (`78354f06..026f7b39`, `d2d1c4a6` inclus)](#32-audit-des-22-commits-dopencode-78354f06026f7b39-d2d1c4a6-inclus)
  - [3.3 Verdict par fonctionnalité majeure](#33-verdict-par-fonctionnalité-majeure)
  - [3.4 État réel des tests (`npm test` vs runtime TauriTavern)](#34-état-réel-des-tests-npm-test-vs-runtime-tauritavern)
- [4. Plan de reprise (« Ce qu'il faut reprendre et corriger »)](#4-plan-de-reprise--ce-quil-faut-reprendre-et-corriger-)
  - [4.1 Fiches techniques priorisées (P0 à P2)](#41-fiches-techniques-priorisées-p0-à-p2)
  - [4.2 Mises à jour requises dans `README.md`](#42-mises-à-jour-requises-dans-readmemd)
- [5. Axes d'amélioration et Roadmap RP nouvelle génération](#5-axes-damélioration-et-roadmap-rp-nouvelle-génération)
  - [5.1 Évaluation critique de la recherche OpenCode face à `HEAD`](#51-évaluation-critique-de-la-recherche-opencode-face-à-head)
  - [5.2 Comparatif avec l'écosystème SillyTavern (2025–2026)](#52-comparatif-avec-lécosystème-sillytavern-20252026)
  - [5.3 Enseignements de la littérature LLM (2024–2026)](#53-enseignements-de-la-littérature-llm-20242026)
  - [5.4 Feuille de route concrète en 4 horizons (H0–H3)](#54-feuille-de-route-concrète-en-4-horizons-h0h3)

---

## 1. Synthèse exécutive

### État réel du projet VectTauri

**VectTauri** (version `2.0.0` dans [manifest.json](file:///home/sam/Documents/VectTauri/manifest.json)) est un fork de **VectFox** (KritBlade) adapté à **TauriTavern**. Sa base résulte de la convergence de trois strates :

1. **Socle d'adaptation TauriTavern** (`lunarcadedigital/VectTauri`) : suppression du plugin serveur Node **Similharity** au profit d'un shim HTTP in-WebView (`/api/plugins/similharity/*`), stockage KV via `api.extension.store`, pont vers le moteur Rust `redb`/`candle` (`/api/vector/*`), appels REST directs Qdrant et appels d'embeddings / Jev depuis le WebView. Ce socle a également introduit trois fonctionnalités propres dans `src/features/vecttauri/` : **Story State**, **Core Facts** et **Last Retrieval**.
2. **Portage VectFox 4.0.0 et 4.0.1** : mise à niveau vers `vectfox/Dev` (`c4e3cf74`, VectFox 4.0.0 — schéma EventBase 1.4, descriptions LoreBase, export/import complet de lorebook, *Allow again / Disallow again*, ghosting basé sur les messages lus et empreintes sur les mots), suivie du merge [`d2d1c4a6`](file:///home/sam/Documents/VectTauri) reprenant 8 commits post-4.0.0 (`03f4e80b..e6829888` : toast de troncature mémoire, rédaction des secrets dans les erreurs, mises à jour documentaires).
3. **Travaux d'OpenCode (`78354f06..026f7b39`, soit 22 commits en incluant `d2d1c4a6`)** : réparations d'infrastructure Phase 0 (`de0d3630` classement sur Standard, `7ff1d31b` clé Qdrant Cloud, `e5471f22`/`d6a6e1df` diagnostics et textes) et optimisations Phase 1 (`0f7c7aa9` parallélisation du reply step, `eb8e65c6`/`bca46cd8`/`f9cb8e00` cache d'embeddings LRU + single-flight, `60595199`/`13ba4d81` plafond de pièces de recherche et lots de 5 StoryArc, `4e50955b` append de fenêtres, `4c97c804` IDF par tranches, `9043d433` pagination Database Browser, `ff9f35f2` filtre serveur du récapitulatif).

### Verdict global : est-ce que ça marche ?

> [!WARNING]
> **Verdict : ⚠️ Partiellement fonctionnel — le cœur EventBase / LoreBase / StoryArc sur Qdrant local tourne, mais des défauts critiques non vus par les mocks affectent les ajouts VectTauri, Standard (hors chemin simple) et Qdrant Cloud.**

La suite automatisée `npm test` passe intégralement en environnement mocké (**292 fichiers / 4 527 tests passés**, 1 fichier / 6 tests ignorés, code de sortie `0`). Cependant, l'audit statique et l'analyse du graphe d'exécution réel dans TauriTavern montrent un contraste net :

- **Ce qui fonctionne bien en production** : le cycle EventBase + AutoSync + Summarizer Injection + Ghosting sur **Qdrant local** ; le schéma 1.4, l'empreinte sans balisage HTML, la sérialisation des écritures (`builtin-write-order.js`), la non-fuite des clés dans les logs/erreurs, LoreBase (Jev et High Accuracy), Entity-Lore, StoryArc, Agent Mode, Reply Lore, Slash Commands et l'API publique `globalThis.VectFox`.
- **Ce qui est cassé ou sérieusement dégradé en production** :
  1. **Last Retrieval (`openRetrievalInspector`) est systématiquement cassé** (écrit sous UUID `chatMetadata.integrity`, lu sous nom de chat `getCurrentChatId()`).
  2. **Les dossiers racine hérités (`core/`, `backends/`, `providers/`, `utils/` — 48 fichiers)** ne sont **pas morts** : la quasi-totalité est toujours importée en runtime par `src/features/vecttauri/` et 5 autres modules `src/`, hors couverture d'ESLint, Knip et `dependency-cruiser`. Cela force **Core Facts** à passer par l'ancien `backends/qdrant.js` (403 sur Qdrant Cloud) et à perdre l'auto-pin, l'invalidation de cache et la déduplication.
  3. **Story State** oublie de nettoyer `STORY_STATE_PROMPT_TAG` dans `clearInterceptorPrompts`, laissant son dernier bloc figé dans le prompt après désactivation.
  4. **Parallélisation (`0f7c7aa9`)** : `coreFactsInjection` dans `Promise.all` n'a aucun timeout ni `AbortSignal`, risquant de bloquer toute la génération RP si Qdrant ne répond pas.
  5. **Qdrant Cloud (`7ff1d31b`)** échoue en `403` dans `checkQdrantBackend` (Diagnostics), perd son indicateur `"Key saved"` au rechargement (`keyStatus`), ne peut pas être effacé via `clearKeyBox` ni migré vers le coffre local, et reste exposé aux règles CORS/preflight/CSP de la WebView.
  6. **Standard (`de0d3630`)** casse sur `getSavedHashes`, `queryMultipleCollections` et `purgeAllVectorIndexes` pour les sources `custom`/`electronhub`, ignore `metadata[i].score`, et reste en scan IPC séquentiel de 50 000 clés sur `Summarizer Injection`.

### Points forts et urgences à reprendre

| Forces acquises | Urgences absolues (P0) |
|---|---|
| Modèle mémoire événementiel riche (EventBase 1.4 + graphe causal StoryArc + LoreBase dense/sparse/Jev + Entity-Lore + Story State + Core Facts). | **P0-1** : Aligner la clé de trace `Last Retrieval` sur `getChatUUID()` et enregistrer `recency`/`_anchorBoost`/`formula`. |
| Shim HTTP Similharity 4.0.0 in-WebView supprimant la dépendance à Node.js/Termux, avec file d'écriture ordonnée et masquage strict des secrets. | **P0-2** : Migrer les 8 fichiers `src/` hors de `core/`, `backends/`, `providers/`, `utils/` et borner `coreFactsInjection` par `runBoundedRetrieval`. |
| Gains de latence Phase 1 mesurés : enregistrement de fenêtres en `O(1)`, IDF non bloquant, lots de 5 StoryArc, récapitulatif paginé côté Qdrant. | **P0-3** : Nettoyer `STORY_STATE_PROMPT_TAG` dans `clearInterceptorPrompts` et ajouter `Core Facts` + `Story State` à `memory-cut-warning.js`. |
| Base saine pour la suite : garde-fous `npm test` (ESLint, Knip, JSCPD, depcruise) et 285+ fichiers alignés sur l'amont VectFox. | **P0-4** : Corriger `apiKey: null` dans `checkQdrantBackend` (`infrastructure-checks.js:325`) pour ne plus casser Diagnostics sur Qdrant Cloud. |

---

## 2. Documentation complète de l'architecture et de l'existant

### 2.1 Architecture en couches et dette de refactorisation

Le chargement démarre par [index.js](file:///home/sam/Documents/VectTauri/index.js) à la racine (requis par TauriTavern lorsque `manifest.json` pointe à la racine), qui importe immédiatement [src/index.js](file:///home/sam/Documents/VectTauri/src/index.js). L'architecture cible sous `src/`, contrôlée par [.dependency-cruiser.cjs](file:///home/sam/Documents/VectTauri/.dependency-cruiser.cjs), impose un flux de dépendances strictement descendant :

```mermaid
flowchart TB
    Root["index.js -> src/index.js (Bootstrap, reglages par defaut, wiring)"]
    App["src/app/ (12 modules : 9 migrations, network-startup, cleanup)"]
    Pub["src/features/public-api/ (globalThis.VectFox, evenements vectfox_*)"]
    Feat["src/features/ (collections, eventbase, lorebase, entity-lore, vector-backend, vecttauri, database-browser, diagnostics, embedding, keyword-search, llm-provider, reply-lore, settings-panel, slash-commands, text-cleaning)"]
    Shared["src/shared/ (primitives sans etat : api-keys, constants, collection-ids, similharity-plugin, retrieval-budget, gui-dna)"]
    ST["src/sillytavern/ (unique facade autorisee vers les APIs hotes SillyTavern/TauriTavern)"]
    Legacy["Dossiers racine herites : core/, backends/, providers/, utils/ (48 fichiers hors depcruise/eslint/knip)"]

    Root --> App
    Root --> Pub
    Root --> Feat
    App --> Feat
    Pub --> Feat
    Feat -->|"Uniquement via index.js (barrel)"| Feat
    Feat --> Shared
    Feat --> ST
    Shared --> ST
    Feat -.->|"Imports directs non bloques (dette 4.0.0+)"| Legacy
```

**Règles de couches vérifiées dans `.dependency-cruiser.cjs`** :
- Aucun cycle autorisé dans `src/` (`no-circular`).
- `src/sillytavern/` n'importe que SillyTavern et lui-même (`host-layer-imports-only-itself`).
- `src/shared/` n'importe jamais `src/features/`, `src/app/` ou `src/index.js` (`shared-not-to-features-or-bootstrap`).
- Les modules `src/features/<A>/` n'importent un autre module `src/features/<B>/` qu'à travers son barrel `src/features/<B>/index.js` (`feature-to-feature-through-barrel`), et aucune feature (hors `public-api`) ne peut importer `src/features/public-api/` (`feature-not-to-public-api`).

> [!CAUTION]
> **Angle mort architectural majeur** : Les règles d'`eslint.config.js`, `knip.jsonc`, `.jscpd-baseline.json` et `.dependency-cruiser.cjs` ne portent que sur `src/**/*.js`. Or les dossiers racine `core/`, `backends/`, `providers/` et `utils/` comptent **48 fichiers** (**46 `.js`** + `dict.txt` + `jieba_rs_wasm_bg.wasm`), dont la quasi-totalité (à l'exception de `core/llm-provider-call.js` et `core/vendor/jieba/jieba_rs_wasm.js`) est **encore importée en runtime** par `src/`, principalement via `src/features/vecttauri/`, `eventbase-retrieval.js`, `eventbase-reply.js`, `chunk-visualizer.js`, `builtin-similharity.js` et `builtin-embedding.js`.

### 2.2 Cycle de vie d'un message RP

Lorsqu'un joueur envoie un message dans TauriTavern, l'intercepteur déclaré dans [manifest.json](file:///home/sam/Documents/VectTauri/manifest.json) (`"generate_interceptor": "vecttauri_rearrangeChat"`) orchestre l'ensemble du cycle mémoire avant l'envoi du prompt au LLM principal :

```mermaid
sequenceDiagram
    participant U as "Utilisateur / TauriTavern"
    participant R as "eventbase-reply.js (vecttauri_rearrangeChat)"
    participant AS as "eventbase-chat-sync.js (AutoSync)"
    participant EB as "eventbase-retrieval.js / StoryArc / AgentMode"
    participant LB as "lorebase-reply.js (LoreBase)"
    participant VT as "src/features/vecttauri/ (Core Facts & Story State)"
    participant G as "summarizer-injection.js (Summarizer & Ghosting)"
    participant W as "memory-cut-warning.js (GENERATE_AFTER_DATA)"

    U->>R: "Envoi message RP"
    R->>R: "clearInterceptorPrompts() + check isVectFoxEnabled()"
    par "AutoSync & Pre-recherche LoreBase"
        R->>AS: "runAutoSyncBeforeReply() (si Ghosting actif, settle lag 1 tour)"
        R->>LB: "prepareLoreBesideRetrieval() (Dense+Sparse Qdrant -> Jev ou High Accuracy)"
    end
    par "Lecture parallele bornee (Promise.all)"
        R->>G: "loadEventWindows (pour Ghosting)"
        R->>G: "runSummarizerInjection (N derniers evenements)"
        R->>VT: "injectCoreFacts (non borne par timeout!)"
    end
    R->>VT: "runStoryStateInjection (note situation presente)"
    R->>EB: "searchAndInjectEventBase() (A1/A2/A3 + StoryArc ou AgentMode)"
    EB->>R: "Injection <VectFoxMemory> + trace Last Retrieval"
    R->>G: "applyGhosting() (retire anciens messages lus par batchSize)"
    U->>W: "GENERATE_AFTER_DATA : verification de troncature du prompt"
```

**Étapes clés du flux** :
1. **Extraction & Vectorisation (`eventbase-workflow.js`, `eventbase-extractor.js`)** : découpe les messages nettoyés (`storyMessages()`) par fenêtres (défaut taille `2`, chevauchement `0`, jusqu'à `8` fenêtres parallèles). Un LLM extrait `0` à `maxCount` (défaut `3`) événements structurés (schéma `1.4`), filtrés par importance minimale (`3`), puis vectorisés via l'embedding configuré et insérés en pipeline asynchrone.
2. **Synchronisation automatique (`eventbase-chat-sync.js`)** : déclenchée avec debounce sur `MESSAGE_DELETED`, `MESSAGE_SENT`, `MESSAGE_RECEIVED`, `MESSAGE_SWIPED`. Retient le dernier tour (*settle lag*) pour éviter d'extraire une réponse encore *swipée*, sauf lors de l'envoi du message utilisateur suivant (`runAutoSyncBeforeReply` quand Ghosting est actif).
3. **Recherche hybride (chemins A1 / A2 / A3)** :
   - **A1 (Standard + BM25)** et **A2 (Standard + Hybrid, défaut)** : calcul vectoriel sur les candidats top-100 + scoring BM25 client-side + fusion pondérée (A1) ou RRF + bonus double signal (A2) + re-rank (`cosine`, `importance`, `persist`, `recency`).
   - **A3 (Qdrant natif)** : vecteurs denses + vecteurs creux `text_sparse` (BM25 + IDF), fusion RRF côté serveur sur toute la collection en un appel `/points/query`, et re-rank natif par `formula` sous Qdrant `>= 1.13`.
4. **Injection multi-blocs** : place à la position/profondeur configurée (`Core -> Injection`, défaut `In chat`, `depth = 2`) les blocs `EVENTBASE_PROMPT_TAG` (`3_vectfox_eventbase`), `SUMMARIZER_PROMPT_TAG` (`3_vectfox_summarizer`), `CORE_FACTS_PROMPT_TAG` (`3_vecttauri_corefacts`) et `STORY_STATE_PROMPT_TAG` (`3_vecttauri_storystate`), tandis que LoreBase arme son injection `<VectLorebook>` via `armScan`.

### 2.3 Transport Similharity WebView, hôte Tauri (`redb`) et Qdrant

TauriTavern n'exécute pas de serveur Node.js pour héberger le plugin Similharity d'amont. VectTauri résout ce problème via un **transport HTTP in-WebView** activé dès que `window.__TAURI_RUNNING__ === true` ([backend-registry.js](file:///home/sam/Documents/VectTauri/src/features/vector-backend/backend-registry.js#L20), [builtin-transport.js](file:///home/sam/Documents/VectTauri/src/features/vector-backend/builtin-transport.js#L30-L38)) :

```mermaid
flowchart LR
    Call["Appelant (StandardBackend, QdrantBackend, LoreBase, Diagnostics)"] -->|"fetch('/api/plugins/similharity/...')"| Intercept["installBuiltinSimilharityTransport()"]
    Intercept -->|"Route /api/plugins/similharity/*"| Shim["builtinFetch() (builtin-similharity.js)"]
    Intercept -->|"Autres URLs"| HostFetch["hostFetch() original"]

    Shim -->|"/health, /backend/init/vectra"| Health["Reponse Similharity 4.0.0 integree"]
    Shim -->|"Routes Qdrant + LoreBase"| BQ["handleBuiltinQdrant() (builtin-qdrant.js)"]
    Shim -->|"Routes Standard / Vectra"| Native["/api/vector/* -> Hote Rust TauriTavern (redb + candle)"]
    Shim -->|"Metadonnees & vecteurs custom/electronhub"| KV["builtin-store.js -> api.extension.store (hex_*)"]
    Shim -->|"/get-embedding, /batch-embeddings"| Emb["embedTextsInWebView() (builtin-embedding.js)"]
    Shim -->|"/lorebase/decisions"| Jev["askDecisionsInWebView() (builtin-decisions.js)"]

    BQ -->|"REST direct (headers api-key)"| Qdrant["Qdrant Local (127.0.0.1:6333) / Qdrant Cloud"]
```

- **Sérialisation des écritures ([builtin-write-order.js](file:///home/sam/Documents/VectTauri/src/features/vector-backend/builtin-write-order.js))** : sérialise les mutations par clé de collection (`vectraWriteKey` / `qdrantWriteKey`) avec mécanisme `overtake` pour qu'une suppression ou purge dépasse et annule les insertions lentes ou doublées (*hedged*) en file d'attente.
- **Stockage KV intégré ([builtin-store.js](file:///home/sam/Documents/VectTauri/src/features/vector-backend/builtin-store.js))** : s'appuie sur `window.__TAURITAVERN__.api.extension.store` (global, préféré) ou `api.chat().store`, sinon `extension_settings.vecttauri.builtinStores`. Les clés sont encodées en `hex_<utf8_hex>` via `sanitizeStoreComponent` pour satisfaire la validation stricte du dépôt Rust `file_extension_store_repository.rs`. Les métadonnées globales de registre (`__vecttauri_registry`) sont conservées dans `extension_settings.vecttauri.builtinGlobal`.
- **Standard (`redb`) vs Client-side ([standard.js](file:///home/sam/Documents/VectTauri/src/features/vector-backend/standard.js), [builtin-similharity.js](file:///home/sam/Documents/VectTauri/src/features/vector-backend/builtin-similharity.js))** :
  - Pour `transformers`, `ollama`, `vllm`, `llamacpp`, `koboldcpp`, `openrouter`, les vecteurs sont gérés côté hôte Rust (`/api/vector/insert`, `/api/vector/query`) et seules les métadonnées/textes résident dans `chunkmeta::<collectionId>`.
  - Pour `CLIENT_SIDE_SOURCES` (`electronhub`, `custom`), `skipNativeInsert = true` : les vecteurs sont calculés dans la WebView et enregistrés dans `chunkmeta::<collectionId>` avec calcul cosinus JS lors de la requête.
- **Qdrant direct ([builtin-qdrant.js](file:///home/sam/Documents/VectTauri/src/features/vector-backend/builtin-qdrant.js))** : gère le mode par collection ou le mode partagé `vecttauri_main` (`qdrantTarget` + filtre `content_type`), les vecteurs nommés dense + `text_sparse` IDF, les requêtes `/points/query` (RRF et `formula` rerank Qdrant ≥ 1.13), le journal de changements `vecttauri_changes` (`change_number`) et les clés/descriptions LoreBase (`vecttauri_lorebase_keys`).

### 2.4 Gestion des clés API et secrets dans le WebView

TauriTavern masque les secrets renvoyés au client et bloque `/api/secrets/find` (*« Keys exposure not allowed »*) tant que l'exposition des clés n'est pas autorisée. Les appels de chat (EventBase, StoryArc, Agent Mode, modèle LoreBase) passent par le Connection Manager côté hôte et ne nécessitent donc aucune clé en clair dans le WebView. En revanche, les appels directs du shim (embeddings WebView, Jev `/systemone`, Qdrant Cloud) requièrent la clé en clair.

Deux mécanismes coexistent ([api-keys.js](file:///home/sam/Documents/VectTauri/src/shared/api-keys.js), [builtin-credentials.js](file:///home/sam/Documents/VectTauri/src/features/vector-backend/builtin-credentials.js), [api-key-boxes.js](file:///home/sam/Documents/VectTauri/src/features/settings-panel/api-key-boxes.js), [jev-key-box.js](file:///home/sam/Documents/VectTauri/src/features/settings-panel/jev-key-box.js)) :

| Boîte / Emplacement | Slot SillyTavern | Coffre local `__vecttauri_credentials` | Ordre de résolution (`resolveBuiltinKey`) |
|---|---|---|---|
| **OpenRouter Embedding** | `SECRET_KEYS.OPENROUTER` (`api_key_openrouter`) | Copié localement à la saisie | Local d'abord (ou `/api/secrets/find` en premier si `secretId` de profil fourni), avec coupe-circuit HTTP 403 par session (`hostSecretsForbidden`). |
| **vLLM / Custom Embedding** | `SECRET_KEYS.CUSTOM` (`api_key_custom`) + `SECRET_KEYS.VLLM` (`api_key_vllm`) | Copié localement à la saisie | Idem. |
| **Jev API key** | Aucun (non écrit dans les secrets hôtes) | Clé isolée pour Jev uniquement | Jev prioritaire -> sinon clé fournisseur locale -> sinon `/api/secrets/find` (ou sans `Authorization` sur Custom sans clé). |
| **Qdrant Cloud API key** | Slot custom `'api_key_qdrant'` (`shouldReadSecretState: false`) | Copié localement à la saisie (`7ff1d31b`) | `resolveQdrantApiKey()` lit le coffre local si `canKeepBuiltinKeys()` est vrai (avec angles morts sur `keyStatus`, `clearKeyBox` et `checkQdrantBackend`). |

La sécurité des logs et erreurs est assurée par [builtin-safety.js](file:///home/sam/Documents/VectTauri/src/features/vector-backend/builtin-safety.js) (`redactKeyMaterial`, `serverFailureText`) et les correctifs `4ae84e9b` (nettoyage des URLs et réponses d'erreur dans Diagnostics, profils et listes vLLM).

### 2.5 Pipeline d'embeddings, cache LRU et single-flight

Introduit par `eb8e65c6` et affiné par `bca46cd8` et `f9cb8e00`, le module [embedding-cache.js](file:///home/sam/Documents/VectTauri/src/features/vector-backend/embedding-cache.js) fournit un cache **LRU de 256 entrées** doublé d'un mécanisme **single-flight** (`inFlight`) :
- **Clé de cache** : `${provider}\0${model}\0${endpoint}\0${dimension}\0${sha256(trim(text))}`.
- **Garde-fous** : si `crypto.subtle` est absent ou si l'identité du modèle ne peut être résolue (`embeddingIdentity` retourne `null`), le cache est contourné sans risque de collision (`f9cb8e00`).
- **Déduplication** : `embeddingsFromCacheOr` déduplique les textes trimmés identiques au sein d'un même lot et fusionne les requêtes concurrentes sur le même texte dans `inFlight`.
- **Retries & couverture** : `vector-api.js` encapsule `getQueryVector` / `searchCollectionsTogether` avec `embedWithOneRetry` (1 retry après `1 000 ms`), tandis que `builtin-embedding.js` encapsule `embedTextsInWebView` (OpenRouter, Ollama, vLLM, LlamaCpp, KoboldCpp, Custom, ElectronHub). *Voir la section 3/4 pour les défauts de double mise en cache, d'`*_url_override` et de couplage `AbortSignal`.*

### 2.6 Documentation fonctionnelle et technique par module

| Module | Fichiers principaux (`src/`) | Rôle, mécanismes clés et contrats |
|---|---|---|
| **EventBase (Schéma 1.4 & Fenêtres)** | [eventbase-schema.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-schema.js), [eventbase-extractor.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-extractor.js), [eventbase-workflow.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-workflow.js), [eventbase-store.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-store.js), [eventbase-message-hash.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-message-hash.js) | `EVENTBASE_SCHEMA_VERSION = 1.4` : ajoute `sub_tags` (`title` sur `characters`, `faction` sur `locations`), retire `factions` (groupes déplacés dans `concepts` et fusionnés dans `keywords`), borne `scene_time` à 100 code points, encode `packTimelineSortKey(windowStart, eventOrder)`. Empreintes de message calculées sur le nom et le texte sans HTML (`eventbase-message-hash.js`). Journalisation en `O(1)` en place via `markWindowExtracted` (`4e50955b`). |
| **Summarizer Injection & Ghosting** | [summarizer-injection.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/summarizer-injection.js), [memory-cut-warning.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/memory-cut-warning.js) | Injecte les N derniers événements (défaut `15`, plafond `10 000` car.) dans l'ordre chronologique. Sur Qdrant, `ff9f35f2` interroge via filtre serveur `source_window_end >= windowStart`. **Ghosting** retire du prompt les messages lus déjà couverts par EventBase (tout en protégeant `keepRecent >= 1`, la profondeur de scan World Info et les sources tierces), avec option `eventbase_ghost_batch_size` pour préserver le préfixe KV-cache. `memory-cut-warning.js` avertit par toast jaune si SillyTavern tronque `EVENTBASE_PROMPT_TAG` ou `SUMMARIZER_PROMPT_TAG`. |
| **AutoSync** | [eventbase-chat-sync.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-chat-sync.js) | Sérialisé (`autoSyncRunGoingOn`), déclenché sur les événements de message avec *settle lag* (`eventbase_autosync_window_turns * 2`, forcé à `1` tour si Summarizer Injection est actif). En mode Ghosting, `runAutoSyncBeforeReply` tourne en parallèle de la recherche et est borné par `retrieval_timeout_ms`. |
| **Story State *(VectTauri)*** | [story-state.js](file:///home/sam/Documents/VectTauri/src/features/vecttauri/story-state.js), [eventbase-workflow.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-workflow.js#L466-L470), [eventbase-reply.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-reply.js#L122-L133) | Maintient une note structurée sur la situation présente (`SITUATION`, PJ, relations, objets/capacités, objectifs) injectée dans `eventbase-reply.js:122-133` sous `STORY_STATE_PROMPT_TAG` (`3_vecttauri_storystate`) et mise à jour après les runs EventBase dans `eventbase-workflow.js:466-470`. Comporte verrou `story_state_locked`, garde anti-rétrécissement `isSuspectShrink`, boutons *Update now*, *Rebuild from whole chat*, *Clear note*. |
| **Core Facts *(VectTauri)*** | [eventbase-core-facts.js](file:///home/sam/Documents/VectTauri/src/features/vecttauri/eventbase-core-facts.js), [eventbase-reply.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-reply.js#L122-L133), [chunk-visualizer.js](file:///home/sam/Documents/VectTauri/src/features/database-browser/chunk-visualizer.js) | Épinglage manuel (`Pin`/`Unpin`) d'événements dans `pinnedEventHashes` (métadonnées de collection), injecté dans `eventbase-reply.js:122-133` sous `CORE_FACTS_PROMPT_TAG` (`3_vecttauri_corefacts`) sans passer par le Top-K. *(Voir audit §3/§4 : reste branché sur `backends/backend-manager.js` et `core/`).* |
| **Last Retrieval *(VectTauri)*** | [retrieval-inspector.js](file:///home/sam/Documents/VectTauri/src/features/vecttauri/retrieval-inspector.js), [eventbase-retrieval.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-retrieval.js#L831) | Enregistre la trace de la dernière récupération (`eventbase-retrieval.js:831`) et l'affiche via le bouton **Last retrieval** (requête, backend, scores, événements injectés et rejetés). *(Voir audit §3/§4 : cassé en production par divergence de clé chat).* |
| **LoreBase** | [lorebase-reply.js](file:///home/sam/Documents/VectTauri/src/features/lorebase/lorebase-reply.js), [lorebase-jev.js](file:///home/sam/Documents/VectTauri/src/features/lorebase/lorebase-jev.js), [lorebase-keys.js](file:///home/sam/Documents/VectTauri/src/features/lorebase/lorebase-keys.js), [lorebase-vectors.js](file:///home/sam/Documents/VectTauri/src/features/lorebase/lorebase-vectors.js), [lorebase-storage.js](file:///home/sam/Documents/VectTauri/src/features/lorebase/lorebase-storage.js), [lorebase-tester.js](file:///home/sam/Documents/VectTauri/src/features/lorebase/lorebase-tester.js) | Remplace le déclenchement lexical de World Info par un filtrage LLM (Qdrant requis). Génère en 1 appel clés + `description` (≤ 2 000 car.). **Fast and Cheap [Jev]** (`jev-latest`, seuil `0.25`, pré-filtrage vectoriel si > 100 entrées, arrêt au premier refus de budget) vs **High Accuracy** (sommaire en fin de `system` pour KV-cache, `pick_limit` 6, saute les entrées trop grandes). Export/import unifié `<livre>-lorebook.vectfox.json` avec verrous intelligents ; log du taux de cache prompt en `log.verbose` (`9106eaf9`). |
| **Entity-Lore** | `src/features/entity-lore/` | Génère des fiches PNJ structurées (5 sections `[Identity]`, `[Personality]`, `[Background]`, `[Key events]`, `[Relationships]`, ≤ 600 mots / 15 événements) dans `VectFox NPCs - <chat>` après les runs EventBase (`write_at` 10, `catch_up_every` 30, max 5 entrées/run). Requiert StoryArc + LoreBase (Qdrant). Supporte *Allow again* / *Disallow again*, *Lock*, réactivité aux fusions/scissions/masquages de l'onglet Entity de StoryArc. |
| **StoryArc** | [story-arc-core.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/story-arc-core.js), [story-arc-links.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/story-arc-links.js), [story-arc-retrieval.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/story-arc-retrieval.js), [story-arc-web.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/story-arc-web.js), [story-arc-entity-ui.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/story-arc-entity-ui.js) | Relie les événements (`continues`, `caused_by`, `reveals`) par lots de 5 (`LINK_BATCH_SIZE = 5` avec repli unitaire). Route chaque question selon 7 formes (`scene`, `first_time`, `last_time`, `chain`, `why`, `bigger_plot`, `current`) ou tour ordinaire. Inclut *LinkGraph* (`force-graph-1.52.0.min.js`) et *Entity* (limité à `People` depuis `ENTITY_KINDS` 4.0.0). Requiert Qdrant. |
| **AgentMode** | [agentic-retrieval.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/agentic-retrieval.js) | Planificateur LLM lisant les N derniers tours (`agentic_retrieval_chat_depth`, défaut `3`) et exécutant 1–6 recherches complémentaires en parallèle contre Qdrant, ajoutant jusqu'à 5 événements (`seatPlannerHits`). Désactivé quand StoryArc est actif ; partage `generationRateLimiter`. |
| **Reply Lore** | `src/features/reply-lore/` | Écoute `GENERATION_AFTER_COMMANDS` et `WORLD_INFO_ACTIVATED`, distingue les entrées injectées par LoreBase de celles de SillyTavern avec motif d'activation, consultable depuis le menu baguette (*Last reply's lore*). |
| **Database Browser** | [database-browser.js](file:///home/sam/Documents/VectTauri/src/features/database-browser/database-browser.js), [chunk-visualizer.js](file:///home/sam/Documents/VectTauri/src/features/database-browser/chunk-visualizer.js), `size-inspector.js` | Gestion des collections (filtres, pause, verrous chat/personnage, export JSON/PNG, import, compactage Qdrant, resync), *Chunk Visualizer* (édition complète, épinglage, suppression en masse), recherche multi-collections, *Collections by size* (capé à 5 000 points), gestion clés/vecteurs/leftovers LoreBase et pagination par 50 des lignes *StoryArc links*. |
| **Slash Commands** | `src/features/slash-commands/` | 6 commandes STscript : `/vf-browser`, `/vf-status`, `/vf-enable`, `/vf-search`, `/vf-sync`, `/vf-vectorize`, compatibles `return=object` et pipes Quick Replies. |
| **API publique `globalThis.VectFox`** | `src/features/public-api/` | Publie `globalThis.VectFox`, émet 7 événements `vectfox_*`, expose `eventBase`, `loreBase`, `entityLore`, `chat.registerMessageSource`, `ownRequestSignal`, avec panneau de consentement par groupe d'écriture sous *PublicAPI*. |
| **Migrations & Banc de tests** | `src/app/` (12 modules), `tests/` | 9 migrations idempotentes au démarrage (`connection-setting-names`, `embedding-provider-key`, `semantic-world-info-settings`, `retired-settings`, `chunkbase-settings`, `collection-retired-fields`, `eventbase-progress`, `eventbase-records-of-other-accounts`, `forced-values`) + `network-startup.js`, `retired-collections.js`, `eventbase-window-record-cleanup.js`. Banc Vitest + ESLint + Knip + JSCPD + depcruise + Playwright E2E. |

---

## 3. Audit de fonctionnement détaillé (« Ça marche ou pas ? »)

### 3.1 Bilan de l'adaptation TauriTavern et des dossiers racine hérités

1. **Dossiers racine (`core/`, `backends/`, `providers/`, `utils/`)** : contrairement à l'hypothèse implicite de refactorisation complète sous `src/`, ces 4 dossiers contiennent **48 fichiers** (**46 `.js`**, `dict.txt`, `jieba_rs_wasm_bg.wasm`), dont la quasi-totalité (tout sauf `core/llm-provider-call.js` et `core/vendor/jieba/jieba_rs_wasm.js`, ce dernier étant un doublon de `src/vendor/jieba/`) est **encore chargée en runtime** par `src/` via 8 fichiers points d'entrée (`eventbase-core-facts.js`, `story-state.js`, `retrieval-inspector.js`, `eventbase-retrieval.js`, `eventbase-reply.js`, `chunk-visualizer.js`, `builtin-similharity.js`, `builtin-embedding.js`).
   - **Conséquence critique** : `src/features/vecttauri/eventbase-core-facts.js` réactive `backends/backend-manager.js` -> `backends/qdrant.js` et `backends/standard.js`, qui sont des versions pré-refactoring dépourvues des correctifs `7ff1d31b`, `de0d3630` et du support `qdrantTarget` (`vecttauri_main`). De plus, deux versions divergentes de `eventbase-injection.js` coexistent (`core/eventbase-injection.js` contient `formatCoreFactsBlock`, `_relativeTimeLabels` et le champ mort `factions`, alors que `src/features/eventbase/eventbase-injection.js` est à jour sur le schéma 1.4).
2. **Adaptation Standard (`redb`) et Transport WebView (`de0d3630`, `8544a694`)** :
   - Le chemin nominal (`insert` / `query` mono-collection sur `transformers`/`ollama`/`vllm`/`openrouter` via `/api/vector/*`, ou `custom`/`electronhub` via `chunkmeta::*` + cosinus JS + BM25) **fonctionne** désormais après `de0d3630`.
   - En revanche, **3 méthodes de `StandardBackend`** (`getSavedHashes` -> `/api/vector/list`, `queryMultipleCollections` hors `sendsKeyId` -> `/api/vector/query-multi`, `purgeAllVectorIndexes` -> `/api/vector/purge-all`) **contournent le shim** et cassent sur `custom`/`electronhub` (retours vides ou métadonnées non purgées) ou court-circuitent BM25/`chunkmeta::*`.
   - `handleQuery` (`builtin-similharity.js:385-391`) lit `raw.score` ou `native.scores[i]` mais **jamais `nativeMeta[i]?.score`**, risquant de basculer en scores synthétiques si TauriTavern suit le contrat SillyTavern standard.
   - Les **collections mixtes** (chunks avec et sans vecteur stocké dans `chunkmeta::*`) ignorent silencieusement la moitié opposée selon le fournisseur actif.
3. **Qdrant Local vs Qdrant Cloud (`7ff1d31b`, `4ae84e9b`)** :
   - **Qdrant Local** fonctionne de bout en bout (avec `qdrant_host:qdrant_port`, sparse vectors, RRF, formula rerank, LoreBase, StoryArc, AgentMode).
   - **Qdrant Cloud** initie bien la connexion sur le chemin nominal `QdrantBackend.initialize()`, mais **échoue en 403** dans Diagnostics (`checkQdrantBackend` envoie `apiKey: null`) et dans Core Facts (`backends/qdrant.js`), perd l'indicateur visuel `"Key saved"` après rechargement (`keyStatus` ignore `__vecttauri_credentials`), ne se supprime pas via `clearKeyBox`, ne migre pas l'ancienne `settings.qdrant_api_key` vers le coffre local, et reste exposé à d'éventuels blocages CORS/preflight (`OPTIONS` sur `api-key`) ou CSP (`connect-src`) si l'hôte TauriTavern ne proxifie pas `fetch()` côté Rust.

### 3.2 Audit des 22 commits d'OpenCode (`78354f06..026f7b39`, `d2d1c4a6` inclus)

Le tableau suivant audite exhaustivement les **22 commits** présents sur `main` à partir du portage post-4.0.0 (`d2d1c4a6` inclus) jusqu'à `HEAD` (`026f7b39`) :

| # | Commit | Groupe / Sujet | Verdict | Analyse vérifiée & réserves |
|---|---|---|---|---|
| 1 | `d2d1c4a6` | **Portage post-4.0.0** (merge de 8 cherry-picks amont : `03f4e80b`, `6dd7c45d`, `56716a86`, `5272ba6a`, `4ae84e9b`, `6a16d279`, `bddd5ff9`, `e6829888`) | ⚠️ Partiel / Sous conditions | Code porté identique octet pour octet à l'amont (`memory-cut-warning.js`, rédaction secrets `4ae84e9b`, docs `search.md`/`story-arc.md`/`first-setup.md`). **Réserves** : `memory-cut-warning.js:17-20` omet `CORE_FACTS_PROMPT_TAG` et `STORY_STATE_PROMPT_TAG` ; `diagnostics-dialog.js:187,198` lit `qdrant_mode`/`qdrant_cloud_url` inexistants. |
| 2 | `46519310` | Doc *First setup* (emplacement réel des clés embedding et Jev) | ✅ Fonctionnel | Documentation alignée sur le comportement du coffre local WebView. |
| 3 | `d8194f3a` | Doc UI groupe Jev (emplacement clé + libellé) | ✅ Fonctionnel | UI et libellés cohérents sur la page WorldInfo. |
| 4 | `de0d3630` | **Phase 0** — Standard : classement cosinus/natif et boost BM25 rétablis | ⚠️ Partiel / Sous conditions | Répare le chemin principal `insert`/`query`, supprime les erreurs `501` sur `transformers` en recherche simple et ajoute les tests dans `tests/standard-retrieval.test.js` et `tests/builtin-similharity.test.js`. **Réserves** : contournement du shim sur `getSavedHashes`/`queryMultipleCollections`/`purgeAllVectorIndexes`, oubli de `nativeMeta[i]?.score`, et défaut sur collections mixtes. |
| 5 | `7ff1d31b` | **Phase 0** — Qdrant Cloud lit la clé depuis le store VectTauri | ⚠️ Partiel / Sous conditions | `QdrantBackend.initialize()` lit bien `KEY_SLOTS.qdrant` depuis `__vecttauri_credentials`. **Réserves** : `checkQdrantBackend` envoie `apiKey: null` (403), `keyStatus()`/`clearKeyBox`/`migrateLegacyApiKeys` ignorent le coffre local, `backends/qdrant.js` (Core Facts) reste cassé, et risque CORS/CSP WebView non proxifié. |
| 6 | `9106eaf9` | **Phase 0** — Log du taux de cache prompt du pick LoreBase | ✅ Fonctionnel | `pickCacheShare` (`lorebase-reply-core.js:267-273`) calcule correctement le ratio, journalisé en `log.verbose` dans `lorebase-reply.js:151-152` (requiert donc `Console verbosity` = `Verbose` ou `Trace`). |
| 7 | `8544a694` | **Phase 0** — Tests Standard mis à jour sur le nouveau contrat | ✅ Fonctionnel | Met à jour les assertions de contrat `standard.js` dans `tests/backends.test.js`, `tests/embedding-on-key-profiles.test.js` et `tests/vector-query-routing.test.js`. |
| 8 | `e5471f22` | **Phase 0** — Diagnostics & indices alignés sur transport intégré | ⚠️ Partiel / Sous conditions | Sonde `/health` et `/backend/init/vectra` corrigées (`checkServerPlugin`, `checkPluginEndpoints`). **Réserve** : 4 chaînes résiduelles mentionnent encore `"Install Similharity"` / `"Not installed"` (`connection-rows.js:206` notamment pour `transformers`/Standard). |
| 9 | `d6a6e1df` | **Phase 0** — Dernières chaînes ère-plugin remplacées | ⚠️ Partiel / Sous conditions | Nettoie la majorité des bandeaux, mais laisse des occurrences dans `embedding-profile-core.js:64`, `diagnostics-dialog-markup.js:86`, `diagnostics-dialog-core.js:99`, `diagnostics-runner.js:71`, plus la faute `"Simiharit"` dans `network-startup.js` et `production-tests.js`. |
| 10 | `0f7c7aa9` | **Phase 1** — Parallélisation du reply step (`Promise.all`) | ⚠️ Partiel / Sous conditions | Réduit la latence d'attente cumulée à ~15 s au lieu de 45–60 s sans créer de rafale 429 (aucun appel LLM dans ces 3 branches). **Critique** : `coreFactsInjection` dans `Promise.all` (`eventbase-reply.js:222`) n'a **ni `runBoundedRetrieval`, ni timeout, ni `AbortSignal`** ; `runBoundedRetrieval` lui-même n'annule pas les `fetch` après timeout. |
| 11 | `4e50955b` | **Phase 1** — Append en place du registre de fenêtres (`markWindowExtracted`) | ✅ Fonctionnel | Élimine le coût quadratique `O(N^2)` (54,8 ms -> 0,5 ms pour 10 000 fenêtres) tout en gardant la cohérence des caches `WeakMap`. (`markWindowUnfinished` reste en copie, impact marginal). |
| 12 | `60595199` | **Phase 1** — Plafond pièces de recherche (2+2) & lots de 5 StoryArc | ⚠️ Partiel / Sous conditions | Lots de 5 StoryArc robustes grâce au repli unitaire automatique (`story-arc-links.js:230-260`), bien qu'un modèle JSON instable puisse déclencher jusqu'à 12 appels sur un lot. En revanche, `_capSearchPieces` (2+2) **jette le milieu des longs posts RP**, amputant l'action centrale. |
| 13 | `13ba4d81` | **Phase 1** — Réglage UI `Search pieces` sur la page Core | ✅ Fonctionnel | Expose `eventbase_max_search_pieces` (défaut `4`, `1..16`). Non documenté dans `README.md`. |
| 14 | `4c97c804` | **Phase 1** — Passe IDF `corpus-stats.js` par tranches (250 / 40 ms) | ⚠️ Partiel / Sous conditions | Évite le gel de l'UI sur 10 000 chunks. **Bug de course asynchrone** : sans compteur de génération, une invalidation `clearCorpusStatsCache` pendant les yields est écrasée par la fin de `_buildStats` ; `FETCH_LIMIT = 10000` tronque silencieusement au-delà. |
| 15 | `eb8e65c6` | **Phase 1** — Cache d'embeddings LRU 256 + single-flight (`embedding-cache.js`) | ⚠️ Partiel / Sous conditions | Évite les doubles appels dans le cas nominal. **Failles** : double mise en cache (`vector-api.js` + `builtin-embedding.js` sous deux clés d'endpoint différentes) et aucune isolation `AbortSignal` / erreur de lot entre appelants partageant `inFlight`. |
| 16 | `bca46cd8` | **Phase 1** — Clé endpoint sur cache embeddings + lecture réglages par façade | ⚠️ Partiel / Sous conditions | Empêche les collisions multi-serveurs et respecte la couche façade. **Failles** : `embeddingEndpointIdentity` ignore `*_url_override` (`vector-api.js:643-655`) ; modifier l'URL à l'intérieur d'un même profil SillyTavern ne change pas la clé ; `clearEmbeddingCache()` peut être saboté par un `finally` retardataire. |
| 17 | `9043d433` | **Phase 1** — Pagination par 50 des lignes *StoryArc links* (DB Browser) | ⚠️ Partiel / Sous conditions | Réduit le coût d'ouverture du Database Browser (Chunk Visualizer reste non paginé au fetch, `limit: 0`). **Régression** : `measurePageCoverage` (`database-browser.js:1029-1041`) ne valide les `story_links` que s'ils ciblent des `event_id` de la **même page**, faisant chuter artificiellement `linkedCount` vers `0` sur les grandes collections. |
| 18 | `59b6d231` | **Phase 1** — Bandeau Database Browser adapté au transport intégré | ⚠️ Partiel / Sous conditions | Texte mis à jour, mais contient la faute de frappe `"Simiharit"` dans [database-browser-markup.js:100](file:///home/sam/Documents/VectTauri/src/features/database-browser/database-browser-markup.js#L100). |
| 19 | `f9cb8e00` | **Phase 1** — Fallback sans cache si modèle d'embedding inconnu | ✅ Fonctionnel | `embeddingIdentity` retourne `null` et contourne proprement le cache si le modèle d'un profil est illisible. |
| 20 | `295f2b79` | **Phase 1** — Correctifs de suite de tests (façade, GUI-DNA, timing SHA-256) | ✅ Fonctionnel | Résout les 3 échecs observés uniquement lors du run complet `npm test`. |
| 21 | `ff9f35f2` | **Phase 1** — Filtre serveur fenêtre récente Summarizer + pagination Qdrant | ⚠️ Partiel / Sous conditions | Réduit les 100 scrolls à 1 requête sur Qdrant en conservant un ordre identique. **Limites** : sur **Standard**, reste en scan IPC séquentiel `listChunks(50000)` (`handleList` ignore `body.filter`) ; sur Qdrant avec < 15 événements au total et `tip > 500`, retombe tout de même en scan complet ; les autres scans `50 000` (StoryArc à chaque tour, Core Facts, 1er tour Ghosting) subsistent. |
| 22 | `026f7b39` | **Merge final** (`feat/phase0-repairs` -> `main`) | ✅ Fonctionnel | Consolide proprement l'ensemble des 21 commits précédents sur `main`. |

### 3.3 Verdict par fonctionnalité majeure

| Fonctionnalité | Verdict | Explication technique synthétique |
|---|---|---|
| **EventBase + AutoSync + Summarizer + Ghosting (Qdrant local)** | ✅ Fonctionnel | Chaîne bout en bout opérationnelle (schéma 1.4, empreintes sans HTML, `ff9f35f2`, `4e50955b`). Seule réserve : pas de plafond de tokens sur `<VectFoxMemory>` et scan complet au 1er tour de Ghosting. |
| **EventBase sur Standard (`redb` / `custom`)** | ⚠️ Partiel / Sous conditions | Chemin simple `insert`/`query` réparé (`de0d3630`), mais cassé sur `getSavedHashes`, `queryMultipleCollections` (hors `sendsKeyId`), `purgeAllVectorIndexes` pour `custom`/`electronhub`, collections mixtes, `nativeMeta[i]?.score`, et scan lent de Summarizer. |
| **Qdrant Cloud** | ⚠️ Partiel / Sous conditions | Init principale OK (`7ff1d31b`), mais Diagnostics 403 (`apiKey: null`), Core Facts 403 (`backends/qdrant.js`), UI `"Key saved"`/suppression/migration cassées, et exposition CORS/CSP WebView. |
| **Story State *(VectTauri)*** | ⚠️ Partiel / Sous conditions | Injection et mises à jour incrémentales actives, mais `STORY_STATE_PROMPT_TAG` n'est pas nettoyé à la coupure (`clearInterceptorPrompts`), `onFullIngestionRun`/Undo/édition UI sont orphelins, et les défauts UI/code divergent (`2000/1000` vs `1800/700`). |
| **Core Facts *(VectTauri)*** | ❌ À reprendre | Épinglage manuel OK, mais `fetchCoreFacts` passe par l'ancien `backends/backend-manager.js` (casse Qdrant Cloud, scan `50 000`, pas de timeout dans `Promise.all`), et auto-pin, invalidation de cache et déduplication sont débranchés de `src/`. |
| **Last Retrieval *(VectTauri)*** | ❌ À reprendre | Cassé en production : écrit sous `chatMetadata.integrity` (UUID), lu sous `getCurrentChatId()` (nom du chat). Composantes `recency`, `_anchorBoost` et `formula` non enregistrées. |
| **LoreBase (Jev & High Accuracy)** | ✅ Fonctionnel | Dense+sparse Qdrant, descriptions ≤ 2 000 car., Jev `jev-latest`, High Accuracy, export/import unifié et trace cache prompt (`9106eaf9`) opérationnels (Qdrant requis). |
| **Entity-Lore & AgentMode** | ✅ Fonctionnel | Bien branchés sur Qdrant ; Entity-Lore réagit aux événements EventBase et aux fusions/scissions StoryArc. |
| **StoryArc** | ⚠️ Partiel / Sous conditions | Graphe, routeur 7 formes, lots de 5 et onglets *LinkGraph*/*Entity* fonctionnels sur Qdrant, mais `listStoryEvents` scanne jusqu'à `50 000` points **à chaque message RP** dès que StoryArc est actif. |
| **Database Browser** | ⚠️ Partiel / Sous conditions | Toutes les fonctions CRUD/export/import/Chunk Visualizer fonctionnent, mais la métrique `linkedCount` de la ligne *StoryArc links* est faussée par la pagination (`9043d433`), et le bandeau contient `"Simiharit"`. |
| **Reply Lore, Slash Commands, API `VectFox`** | ✅ Fonctionnel | Intégration propre dans `src/`, testée et conforme aux règles de couches. |

### 3.4 État réel des tests (`npm test` vs runtime TauriTavern)

Résultat exact de `npm test` exécuté sur `HEAD` (`026f7b39`) dans `/home/sam/Documents/VectTauri` :

| Étape de `npm test` | Statut exact | Portée réelle vs angles morts en runtime TauriTavern |
|---|---|---|
| `eslint .` | **OK (exit 0)** | Couvre `src/**/*.js`, `tools/`, `scripts/`, `tests/`. **Ignore** `core/`, `backends/`, `providers/`, `utils/` et `src/vendor/**`. |
| `knip` | **OK (0 problème)** | Couvre `src/**/*.js`. **Ignore** les 4 dossiers racine hérités et les imports hôtes (`ignoreUnresolved`). |
| `check:duplicates` (`jscpd`) | **OK (20 clones baseline)** | Vérifie `src/` (0,36 % sur 277 fichiers). **Ignore** les doublons entre `src/` et `core/`/`backends/` (ex. les deux `eventbase-injection.js`). |
| `check:import-graph` (`depcruise`) | **OK (375 modules, 1512 deps)** | Vérifie l'architecture en couches dans `src/`. **N'interdit pas** à `src/` d'importer `core/`, `backends/`, `providers/`, `utils/`. |
| `check:named-exports` | **OK (351 modules, 1502 imports)** | Vérifie existence et casse des exports locaux depuis `index.js`. |
| `check:host-imports` | **SKIP** | Ignoré faute de checkout voisin SillyTavern/TauriTavern (`ST_ROOT`). N'a pas validé les imports hôtes ni les 18 imports directs dans `core/`/`backends/`. |
| `check:profile-request-signal` | **SKIP** | Ignoré faute de checkout TauriTavern ; aucune vérification statique que `custom.signal` atteint `fetch` dans l'hôte réel. |
| `vitest run` (`v4.1.12`) | **OK : 292 fichiers / 4 527 tests passés**, 1 fichier / 6 tests ignorés (`13.02s`) | Tourne sous Node/JSDOM avec **façades hôtes et backends mockés**. `tests/gui-dna-sync.test.js` (6 tests) ignoré (requiert `mvu-helper`). Ne détecte ni CORS/CSP WebView, ni format réel `/api/vector/*` de TauriTavern, ni les décalages de clés `chatMetadata.integrity` vs `getCurrentChatId()`. |
| Playwright E2E (`npm run test:e2e`) | **Non exécuté** | `tests/Eventbase-test.spec.js` requiert une instance vivante (`localhost:8000` / `100.102.50.77:7598`), `headless: false` et login manuel. |

---

## 4. Plan de reprise (« Ce qu'il faut reprendre et corriger »)

### 4.1 Fiches techniques priorisées (P0 à P2)

#### `[P0-1]` Réparer Last Retrieval (`openRetrievalInspector`)
- **Fichiers & lignes** : [src/features/eventbase/eventbase-retrieval.js:830-846](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-retrieval.js#L830-L846), [src/features/vecttauri/retrieval-inspector.js:23-25,53-54](file:///home/sam/Documents/VectTauri/src/features/vecttauri/retrieval-inspector.js#L53-L54).
- **Problème concret en RP** : La trace est enregistrée sous `chatMetadata.integrity` (UUID) mais lue sous `getCurrentChatId()` (nom du chat). Le bouton **Last retrieval** affiche toujours *« No retrieval yet for this chat »*. De plus, `recency`, `_anchorBoost` et `formula` affichent `—` faute d'être sauvegardés dans `scored` / `components`.
- **Solution recommandée** : Utiliser `getChatUUID()` (via `src/shared/collection-ids.js`) à l'écriture et à la lecture ; inclure `recency`, `_anchorBoost` et `components.formula` dans `buildRetrievalTrace`.

#### `[P0-2]` Débrancher `core/`, `backends/`, `providers/`, `utils/` et borner `coreFactsInjection`
- **Fichiers & lignes** :
  - Imports hérités dans `src/` : [eventbase-core-facts.js:18-23](file:///home/sam/Documents/VectTauri/src/features/vecttauri/eventbase-core-facts.js#L18-L23), [story-state.js:33-42](file:///home/sam/Documents/VectTauri/src/features/vecttauri/story-state.js#L33-L42), [retrieval-inspector.js:7-8](file:///home/sam/Documents/VectTauri/src/features/vecttauri/retrieval-inspector.js#L7-L8), [eventbase-retrieval.js:26](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-retrieval.js#L26), [eventbase-reply.js:36-37](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-reply.js#L36-L37), [chunk-visualizer.js:23](file:///home/sam/Documents/VectTauri/src/features/database-browser/chunk-visualizer.js#L23), [builtin-similharity.js:18](file:///home/sam/Documents/VectTauri/src/features/vector-backend/builtin-similharity.js#L18), [builtin-embedding.js:12](file:///home/sam/Documents/VectTauri/src/features/vector-backend/builtin-embedding.js#L12).
  - Timeout manquant : [eventbase-reply.js:222-224](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-reply.js#L222-L224) et [bounded-retrieval.js:48-60](file:///home/sam/Documents/VectTauri/src/features/vector-backend/bounded-retrieval.js#L48-L60).
- **Problème concret en RP** : `Core Facts` exécute un deuxième gestionnaire de backends (`backends/qdrant.js`, 403 sur Qdrant Cloud, pas de `qdrantTarget`) sans aucun timeout ni `AbortSignal` dans `Promise.all` — une panne Qdrant gèle la génération RP indéfiniment. Deux versions divergentes de `eventbase-injection.js` coexistent.
- **Solution recommandée** : Rapatrier `eventbase-pins.js`, `core-facts-cache.js`, `retrieval-trace.js`, `keyword-boost.js`, `bm25-scorer.js`, `embeddings-openai.js` et `string-utils.js` dans `src/`, fusionner `formatCoreFactsBlock` dans `src/features/eventbase/eventbase-injection.js` (schéma 1.4 sans `factions`), unifier `CORE_FACTS_PROMPT_TAG` / `STORY_STATE_PROMPT_TAG` dans `src/shared/constants.js`, brancher `fetchCoreFacts` sur `src/features/vector-backend/` (`has_id` ciblé sans scan 50 000), envelopper `coreFactsInjection` dans `runBoundedRetrieval` avec `AbortController`, interdire `^(core|backends|providers|utils)/` dans `.dependency-cruiser.cjs`, puis supprimer les 48 fichiers racine.

#### `[P0-3]` Nettoyer `STORY_STATE_PROMPT_TAG` et surveiller Core Facts / Story State dans `memory-cut-warning`
- **Fichiers & lignes** : [eventbase-reply.js:110-114](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-reply.js#L110-L114), [memory-cut-warning.js:17-20](file:///home/sam/Documents/VectTauri/src/features/eventbase/memory-cut-warning.js#L17-L20), [story-state.js:50-51,439,581,661](file:///home/sam/Documents/VectTauri/src/features/vecttauri/story-state.js#L661), [chathistory-page-markup.js:133-165](file:///home/sam/Documents/VectTauri/src/features/settings-panel/chathistory-page-markup.js#L133-L165), [settings-panel.js:1709-1710](file:///home/sam/Documents/VectTauri/src/features/settings-panel/settings-panel.js#L1709-L1710).
- **Problème concret en RP** : Couper *Use Story State*, le Master Switch ou lancer un *quiet prompt* laisse l'ancien `<VectTauriStoryState>` injecté dans le prompt SillyTavern pour tous les tours suivants. De plus, si SillyTavern tronque Core Facts ou Story State, aucun toast jaune ne prévient le joueur. Enfin, `onFullIngestionRun`, `setStoryStateText` et `undoStoryState` sont orphelins et les défauts divergent (`2000/1000` en UI vs `1800/700` en fallback).
- **Solution recommandée** : Vider `STORY_STATE_PROMPT_TAG` dans `clearInterceptorPrompts(settings)` ; ajouter `CORE_FACTS_PROMPT_TAG` et `STORY_STATE_PROMPT_TAG` à `BLOCKS` dans `memory-cut-warning.js` ; aligner `defaultSettings` dans `src/index.js` ; brancher `onFullIngestionRun` en fin de vectorisation et exposer l'éditeur/Undo dans `storyStateCard()`.

#### `[P0-4]` Corriger `apiKey: null` dans `checkQdrantBackend` (Diagnostics Qdrant Cloud)
- **Fichier & lignes** : [src/features/diagnostics/infrastructure-checks.js:320-332](file:///home/sam/Documents/VectTauri/src/features/diagnostics/infrastructure-checks.js#L320-L332).
- **Problème concret en RP** : `Diagnostics` échoue systématiquement en HTTP `403` sur Qdrant Cloud alors que le chat fonctionne.
- **Solution recommandée** : Résoudre `resolveQdrantApiKey()` (ou passer par `QdrantBackend.initialize()`) avant `/backend/init/qdrant`, et permettre à `builtin-qdrant.js::initialize()` un fallback sur `resolveQdrantApiKey()` en mode `canKeepBuiltinKeys()`.

#### `[P1-1]` Persistance UI, suppression, migration et transport CORS/CSP de la clé Qdrant Cloud
- **Fichiers & lignes** : [builtin-qdrant.js:149-175,272,1685-1690](file:///home/sam/Documents/VectTauri/src/features/vector-backend/builtin-qdrant.js#L1685-L1690), [api-key-boxes.js:133-151](file:///home/sam/Documents/VectTauri/src/features/settings-panel/api-key-boxes.js#L133-L151), [api-keys.js:362-374](file:///home/sam/Documents/VectTauri/src/shared/api-keys.js#L362-L374).
- **Problème concret en RP** : Après rechargement, la boîte Qdrant affiche `"Your Qdrant Cloud API key"` au lieu de `"Key saved"`, le bouton corbeille (`clearKeyBox`) ne supprime rien, l'ancienne `settings.qdrant_api_key` n'est pas migrée dans `__vecttauri_credentials`, `accept-encoding: identity` est ignoré par Fetch, et le WebView reste exposé aux refus CORS/preflight `OPTIONS` ou CSP `connect-src`.
- **Solution recommandée** : Interroger `hasBuiltinKey(KEY_SLOTS.qdrant)` dans `keyStatus()`, purger `forgetBuiltinKey` dans `clearKeyBox` quand `shouldReadSecretState === false`, appeler `rememberBuiltinKey` dans `migrateLegacyApiKeys`, supprimer `accept-encoding: identity`, et proxifier les requêtes Qdrant externes via l'API HTTP native Tauri (`plugin-http`) si `hostFetch` ne le fait pas déjà.

#### `[P1-2]` Rebrancher les mécanismes Core Facts perdus au portage 4.0.0+
- **Fichiers & lignes** : [eventbase-store.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-store.js), [eventbase-retrieval.js:825-827](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-retrieval.js#L825-L827), `src/features/vector-backend/vector-api.js`, [src/index.js](file:///home/sam/Documents/VectTauri/src/index.js), [settings-panel.js:1693](file:///home/sam/Documents/VectTauri/src/features/settings-panel/settings-panel.js#L1693).
- **Problème concret en RP** : L'auto-épinglage (`should_persist && importance >= 8`) est mort, les éditions/suppressions d'événements épinglés restent périmées 5 minutes, un événement épinglé peut être injecté deux fois (`Core Facts` + `EventBase`), et `eventbase_core_facts_max` oscille entre `0` (UI) et `8` (code).
- **Solution recommandée** : Réintégrer `pickAutoPinHashes`/`setEventsPinned`, appeler `invalidateCoreFactsCache` sur toute mutation/import, filtrer avec `dedupeAgainstCoreFacts` avant le slice Top-K, et déclarer `eventbase_core_facts_max` explicitement dans `defaultSettings`.

#### `[P1-3]` Corriger les contournements du shim dans `StandardBackend` et les scores natifs
- **Fichiers & lignes** : [standard.js:174-202,613-661,825-835](file:///home/sam/Documents/VectTauri/src/features/vector-backend/standard.js#L174-L202), [builtin-similharity.js:341-363,385-391](file:///home/sam/Documents/VectTauri/src/features/vector-backend/builtin-similharity.js#L385-L391).
- **Problème concret en RP** : Sur Standard avec `custom`/`electronhub`, `getSavedHashes` renvoie `[]` (re-vectorisation infinie), `queryMultipleCollections` renvoie 0 résultat, `purgeAllVectorIndexes` laisse `chunkmeta::*` orphelin, `nativeMeta[i]?.score` est ignoré (bascule en scores synthétiques), et les collections mixtes oublient la moitié des chunks.
- **Solution recommandée** : Router `getSavedHashes`, `queryMultipleCollections` et `purgeAllVectorIndexes` via `/api/plugins/similharity/*` quand `pluginAvailable === true` ; lire `nativeMeta[i]?.score` en `handleQuery` ; gérer ou avertir sur les collections mixtes.

#### `[P1-4]` Corriger double mise en cache, `*_url_override` et isolation single-flight des embeddings
- **Fichiers & lignes** : [vector-api.js:643-655,675-683](file:///home/sam/Documents/VectTauri/src/features/vector-backend/vector-api.js#L643-L655), [builtin-embedding.js:190-221](file:///home/sam/Documents/VectTauri/src/features/vector-backend/builtin-embedding.js#L190-L221), [embedding-cache.js:107-113,139-188](file:///home/sam/Documents/VectTauri/src/features/vector-backend/embedding-cache.js#L139-L188).
- **Problème concret en RP** : Chaque requête d'embedding consomme 2 slots sur 256 dans le LRU ; désactiver `*_url_override` laisse l'ancienne URL dans la clé de cache ; l'annulation (`Stop`) ou l'erreur sur un texte d'un lot rejette la requête d'un autre appelant concurrent dans `inFlight` ; un `clearEmbeddingCache()` peut être écrasé par un `finally` retardataire.
- **Solution recommandée** : Dédupliquer la couche de cache entre `vector-api.js` et `builtin-embedding.js` ; aligner `embeddingEndpointIdentity` sur `resolveProviderApiUrl` ; vérifier `inFlight.get(k) === flight.promise` dans `finally` ; isoler `AbortSignal` par appelant et découpler les échecs unitaires dans un lot.

#### `[P1-5]` Corriger la course asynchrone de `corpus-stats.js`
- **Fichier & lignes** : [src/features/vector-backend/corpus-stats.js:38-41,102-115,262-277](file:///home/sam/Documents/VectTauri/src/features/vector-backend/corpus-stats.js#L102-L115).
- **Problème concret en RP** : Une invalidation `clearCorpusStatsCache` survenue pendant les yields de 40 ms est écrasée à la fin de `_buildStats`, figeant des scores IDF obsolètes.
- **Solution recommandée** : Ajouter une `Map` `_generations` incrémentée à chaque invalidation et vérifier la génération avant `_cache.set(...)`.

#### `[P1-6]` Corriger la régression `measurePageCoverage` dans Database Browser
- **Fichier & lignes** : [src/features/database-browser/database-browser.js:1029-1041](file:///home/sam/Documents/VectTauri/src/features/database-browser/database-browser.js#L1029-L1041).
- **Problème concret en RP** : La pagination par 50 (`9043d433`) compte `linkedCount` uniquement si les cibles de liens sont sur la **même page** de 50 points, affichant un taux de liaison proche de zéro sur les grands chats.
- **Solution recommandée** : Compter `event.story_links.length > 0` sur la page (avec libellé explicite) sans exiger que la cible appartienne aux 50 IDs de la page courante.

#### `[P2-1]` Éliminer les balayages complets `50 000` restants (Rang 6)
- **Fichiers & lignes** : [story-arc-retrieval.js:69-80,131](file:///home/sam/Documents/VectTauri/src/features/eventbase/story-arc-retrieval.js#L69-L80), [summarizer-injection.js:177,421-440](file:///home/sam/Documents/VectTauri/src/features/eventbase/summarizer-injection.js#L421-L440), [eventbase-core-facts.js:63](file:///home/sam/Documents/VectTauri/src/features/vecttauri/eventbase-core-facts.js#L63).
- **Problème concret en RP** : `StoryArc` scanne toute la collection à **chaque message** même pour un tour ordinaire ; sur Standard, `Summarizer Injection` lit jusqu'à 50 000 clés via IPC séquentiel à chaque tour.
- **Solution recommandée** : Cache de session incrémental pour `listStoryEvents` (ou chargement paresseux selon la route), requêtes par IDs pour Core Facts, et filtre/index `source_window_end` dans `builtin-similharity.js::handleList`.

#### `[P2-2]` Améliorer `eventbase_max_search_pieces` (60595199) et `callLlmForJson`
- **Fichiers & lignes** : [eventbase-retrieval.js:321-330](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-retrieval.js#L321-L330), [agentic-retrieval.js:729-740](file:///home/sam/Documents/VectTauri/src/features/eventbase/agentic-retrieval.js#L729-L740).
- **Problème concret en RP** : Jeter les morceaux centraux d'un long message RP (2+2) ampute l'action du milieu du post ; `callLlmForJson` échoue sur des modèles locaux bavards (déclenchant jusqu'à 12 appels de repli sur un lot de 5 StoryArc).
- **Solution recommandée** : Échantillonner uniformément ou privilégier le dernier message + résumé si dépassement, et extraire le premier bloc JSON équilibré `{...}` dans `callLlmForJson`.

#### `[P2-3]` Nettoyer Diagnostics, message `transformers`/Standard et fautes `"Simiharit"`
- **Fichiers & lignes** :
  - Clés inexistantes : [diagnostics-dialog.js:187,198](file:///home/sam/Documents/VectTauri/src/features/diagnostics/diagnostics-dialog.js#L187) (`qdrant_mode`, `qdrant_cloud_url` au lieu de `qdrant_use_cloud`, `qdrant_url`, `qdrant_host:qdrant_port`).
  - Chaînes ère-plugin : [connection-rows.js:205-206](file:///home/sam/Documents/VectTauri/src/features/settings-panel/connection-rows.js#L205-L206) (faux message *"Install Similharity"* avec `transformers` sur Standard), [embedding-profile-core.js:64](file:///home/sam/Documents/VectTauri/src/features/embedding/embedding-profile-core.js#L64), [diagnostics-dialog-markup.js:86](file:///home/sam/Documents/VectTauri/src/features/diagnostics/diagnostics-dialog-markup.js#L86), [diagnostics-dialog-core.js:99](file:///home/sam/Documents/VectTauri/src/features/diagnostics/diagnostics-dialog-core.js#L99), [diagnostics-runner.js:71](file:///home/sam/Documents/VectTauri/src/features/diagnostics/diagnostics-runner.js#L71).
  - Fautes `"Simiharit"` (7 occurrences) : [database-browser-markup.js:100](file:///home/sam/Documents/VectTauri/src/features/database-browser/database-browser-markup.js#L100), [network-startup.js:68,70,78,80](file:///home/sam/Documents/VectTauri/src/app/network-startup.js#L68), [production-tests.js:126,194](file:///home/sam/Documents/VectTauri/src/features/diagnostics/production-tests.js#L126).

### 4.2 Mises à jour requises dans `README.md`

Pour aligner [README.md](file:///home/sam/Documents/VectTauri/README.md) sur `HEAD` (`026f7b39`), 10 points précis doivent être mis à jour :

| Section / Ligne actuelle | Écart constaté | Correction à apporter |
|---|---|---|
| **Core → Use Qdrant Cloud** (`L265`) & **Limites** (`L817`) | Affirme que Qdrant Cloud est *« non pris en charge sous VectTauri »*. | Documenter la boîte `API key` de la page Core (`7ff1d31b`) et les prérequis CORS/Diagnostics actuels. |
| **Core → Retrieval** (`L295-L308`) | Omet `Search pieces`. | Ajouter `Search pieces` (`eventbase_max_search_pieces`, défaut `4`, `1..16`, commits `60595199`/`13ba4d81`). |
| **ChatHistory → Core facts to inject** (`L357`) | Défaut indiqué par `—`. | Préciser que l'UI initialise à `0` (désactivé) et le fallback à `8`, et documenter la limite actuelle sur Qdrant Cloud tant que `P0-2` n'est pas appliqué. |
| **Story State** (`L751-L767`) | Omet les valeurs par défaut et l'absence d'éditeur manuel. | Indiquer `update_every = 3`, `max_chars = 2000` (`1800` fallback), `max_tokens = 1000` (`700` fallback) et l'absence actuelle de zone d'édition texte. |
| **Toast troncature mémoire** | Absent du manuel. | Documenter le toast jaune (`03f4e80b..56716a86`) indiquant le `Context Size` recommandé quand SillyTavern coupe le bloc mémoire ou Summarizer. |
| **Database Browser** (`L607-L635`) | Omet la pagination *StoryArc links*. | Mentionner la pagination par 50 événements (`9043d433`) sur la ligne *StoryArc links*. |
| **WorldInfo → LoreBase** (`L457-L472`) | Omet `jev-latest` dans le tableau et le log de cache. | Mentionner `jev-latest` et le log du taux de cache prompt en mode `Verbose` (`9106eaf9`). |
| **Limites actuelles — `transformers`** (`L819`) | Affirme que `transformers` échoue en `501` partout. | Préciser que la recherche sur **Standard** avec `transformers` fonctionne désormais via `/api/vector/query` + BM25 (`de0d3630`), seul Qdrant/Test connection demandant un vecteur WebView restant en `501`. |
| **Vérification — compteurs `npm test`** (`L904-L909`) | Affiche `279 fichiers / 4406 tests` (03/12/2026). | Mettre à jour avec `292 fichiers passés, 1 ignoré ; 4 527 tests passés, 6 ignorés` (04/12/2026, `026f7b39`). |
| **Historique des modifications** (`L917-L936`) | S'arrête à VectFox 4.0.0 (`c4e3cf74`). | Ajouter les 22 commits `78354f06..026f7b39` (`d2d1c4a6` inclus : portage post-4.0.0, Phase 0 et Phase 1). |

---

## 5. Axes d'amélioration et Roadmap RP nouvelle génération

### 5.1 Évaluation critique de la recherche OpenCode face à `HEAD`

Le rapport [VectTauri features and performance.md](file:///home/sam/Documents/vecttauri-research/reports/VectTauri%20features%20and%20performance.md) pose un diagnostic juste sur les goulots `O(N)`, le scepticisme face aux benchmarks marketing et les manques cœur du RAG événementiel (budget tokens, verbatim, supersession, harnais d'évaluation). Toutefois, confronté à `HEAD` (`026f7b39`), il comporte **5 angles morts majeurs** :

1. **Oubli des modules propres `src/features/vecttauri/`** : raisonne comme si VectTauri n'avait aucun suivi d'état courant, épingle ou inspecteur, ignorant `Story State`, `Core Facts` et `Last Retrieval` déjà présents dans `eventbase-reply.js:122-133`.
2. **Dérive `core/` vs `src/` non détectée** : suppose un code unifié sous `src/`, ignorant les 48 fichiers racine encore actifs en runtime.
3. **Méconnaissance de RMM (`arXiv:2503.08026`, ACL 2025)** : déclarait « RMM » ambigu dans la littérature, manquant *Reflective Memory Management* (réflexion rétrospective sur les citations réellement utilisées en réponse).
4. **Statut obsolète des phases 0 et 1** : les rangs 1–5, 7–8, 10–14 sont déjà livrés dans les 22 commits jusqu'à `026f7b39`.
5. **Focus KV-cache limité à LoreBase Jev** : ne traite pas la casse permanente du KV-cache du **prompt de génération RP principal** causée par l'injection dynamique de 4–5 blocs à `settings.depth`.

### 5.2 Comparatif avec l'écosystème SillyTavern (2025–2026)

| Extension / Famille | Forces clés (2025–2026) | Ce que VectTauri couvre déjà | Briques RP manquantes à VectTauri |
|---|---|---|---|
| **Memory Books** (`aikohanasaki`) | Hiérarchie *Memory -> Clip -> Consolidation (Arc/Chapter/Book) -> Compaction*, filtres par personnage, Mode Narrateur, aperçu avant sauvegarde. | `EventBase`, `Ghosting`, `Story State`, `Core Facts`. | **Hiérarchie Scène -> Arc -> Saga**, **filtrage par présence de personnage**, **compaction sémantique** et **aperçu/édition avant validation**. |
| **Qvink Memory** | Résumé court terme au message + pool long terme épinglé, indicateur visuel par message dans le chat. | `Summarizer Injection` + `Core Facts`. | **Badges visuels par message** (résumé / épinglé / ghosté) directement dans la bulle de chat. |
| **VectHare** (`Coneja-Chibi`) | Décroissance exponentielle avec plancher et option *temporally blind*, activation conditionnelle. | Décroissance `recency` (`halfLife`) et `should_persist`. | Exemption explicite de décroissance sur faits fondateurs/épinglés dans la formule Qdrant et activation par lieu/casting actif. |
| **mvu-helper / Chronicle / WorldTracker** | Trackers déterministes (inventaire, stats), codex relations, **verrouillage par champ et validation humaine ✓/✗**. | `Story State` (prose à puces ≤ 1 800 car.). | **Verrouillage granulaire par section/ligne** dans `Story State` et **file d'approbation ✓/✗** sur mutations critiques. |
| **DeepLore / WorldsApart** | Coffre Obsidian local, *SmartKeys*, **Lorebook Studio / Key Lab** pour rejouer les déclencheurs sur un chat. | `LoreBase` (dense+sparse+Jev) et `Query Tester`. | **Banc de rejeu interactif** mesurant rappel et coût sur n'importe quel tour passé. |
| **Guided Generations** (`Samueras`) | Directives OOC et contrôle dynamique d'intention du tour suivant. | Lecture brute des N derniers messages. | Exclure les directives OOC du vecteur de recherche ou les exploiter comme signal d'intention pour StoryArc/Planner. |

### 5.3 Enseignements de la littérature LLM (2024–2026)

- **Bi-temporalité & invalidation non destructive — Zep / Graphiti (`arXiv:2501.13956`)** : distinguer temps de validité narrative (`valid_from_msg`, `valid_to_msg`) et temps d'enregistrement. Ne jamais supprimer un fait contredit : fermer son intervalle afin de répondre juste au présent tout en préservant l'historique.
- **Graphe hybride passages + entités — HippoRAG 2 (`arXiv:2502.14802`)** : relier les nœuds d'événements aux passages bruts et utiliser une expansion bornée à 1–2 sauts depuis les graines top-k.
- **Opérations typées & provenance — Mem0 (`arXiv:2504.19413`) & A-MEM (`arXiv:2502.12110`, NeurIPS 2025)** : préférer `ADD / UPDATE / SUPERSEDE / NOOP` avec pointeur de provenance plutôt que la réécriture en place des voisins (source de 54,3 % d'échec temporel selon EMNLP 2026).
- **Hiérarchie & *Dreaming* — H-MEM (`arXiv:2507.22925`, EACL 2026), RAPTOR & MindMemOS (`arXiv:2608.12428`)** : une hiérarchie à 3–4 niveaux gagne +14,98 F1 (et +21,25 F1 en multi-sauts) sur LoCoMo ; le *dreaming* hors-ligne (dédoublonnage + résolution de conflits) monte la précision FactConsolidation de `0.377` à `0.459`.
- **Rétroaction réflexive — RMM (`arXiv:2503.08026`, ACL 2025)** : tracer quels événements récupérés sont réellement cités dans la réponse générée pour rétrograder les distracteurs récurrents sans entraînement RL.
- **Spécificités RP & Context Rot — RoleMRC (`arXiv:2502.11387`), MDRP (`arXiv:2603.19313`), PersonaMem-v2 (`arXiv:2512.06688`), Chroma (2025), Lost in the Middle (`arXiv:2307.03172`)** : un prompt focalisé surclasse un historique massif pollué par des distracteurs ; les LLM échouent fréquemment sur les frontières épistémiques (*Bounding*) sans étiquetage explicite `known_by`.
- **Loi physique du KV-Cache (Anthropic, OpenAI, `llama.cpp`)** : toute mutation en amont du curseur invalide 100 % du KV-cache en aval (perte de la remise `0.1×` et recalcul complet du préfixe).

### 5.4 Feuille de route concrète en 4 horizons (H0–H3)

```mermaid
flowchart LR
    Z1["Zone 1 : Prefixe Statique (0% mutation) — System Prompt, Character Card, Core Facts tries par ID, LoreBase constant"]
    Z2["Zone 2 : Historique Brut Append-Only — Messages anciens figes (Ghosting par batch aligne sur expiration TTL) + Recents"]
    Z3["Zone 3 : Queue Volatile (depth 0..1) — 1. EventBase/StoryArc + LoreBase dynamique (verrouille par epoque) | 2. Story State | 3. Dernier message utilisateur"]
    Z1 --> Z2 --> Z3
```

```mermaid
flowchart LR
    UI["Extension VectTauri WebView (EventBase / StoryArc / LoreBase / Entity-Lore / AgentMode)"]
    UI -->|"Mode 1 : Externe"| QEXT["Qdrant Local / Cloud (builtin-qdrant.js)"]
    UI -->|"Mode 2 : Transition JS (H2.4)"| WASM["Standard / redb + Hybrid JS / Worker (debloque StoryArc/LoreBase sans Qdrant)"]
    UI -->|"Mode 3 : Natif TauriTavern (H3.1)"| IPC["/api/vector-hybrid/* ou IPC Tauri"]
    IPC --> RUST["Moteur Rust embarque : qdrant-edge ou sqlite-vec + FTS5 + ort (ONNX multi-coeurs)"]
```

| Horizon | Chantier | Effort | Impact tokens / latence / qualité | Compatibilité `vectfox` | Livrables techniques |
|---|---|---|---|---|---|
| **H0 — Reprises immédiates** | **H0.1 Consolidation `core/` vs `src/` & P0** | 2–3 j | Neutre latence ; restaure Core Facts Cloud, Last Retrieval et Story State | **Positif** | Corriger `P0-1` à `P0-4` et `P1-1` à `P1-6` ; interdire `core/`/`backends/` dans `.dependency-cruiser.cjs`. |
| **H0 — Reprises immédiates** | **H0.2 Suppression derniers scans `O(N)`** | 2–3 j | **−95 % requêtes Qdrant** en StoryArc & Core Facts ; Standard Summarizer rapide | **Moyen** | Requêtes ciblées par IDs (`Core Facts`), cache incrémental `listStoryEvents`, index `source_window_end` dans `builtin-similharity.js`. |
| **H0 — Reprises immédiates** | **H0.3 Payload sélectif & alignement `README.md`** | 1–2 j | −30 à −70 % bande passante Qdrant | **Faible** | `with_payload` sélectif à l'injection, test A/B RRF `k=2` vs `k=60`, mise à jour des 10 points `README.md`. |
| **H1 — Quick Wins RP** | **H1.1 Budget strict tokens & ordre anti-Lost in the Middle** | 3–5 j | **Plafond strict** (ex. 600–3 500 tokens), évite prompts > 10k et évictions | **Faible** (`src/features/vecttauri/memory-budget.js`) | Allocateur global sur les 5 blocs avec dégradation auto (`DenseText` -> `Summary only` -> `storyLine`) et `Story State` placé juste avant le tour courant. |
| **H1 — Quick Wins RP** | **H1.2 Préservation KV Prompt Caching 3 zones + Epoch Lock** | 3–5 j | **−50 à −90 % coût/TTFT** sur longs chats Anthropic/OpenAI/`llama.cpp` | **Faible à Moyen** | Séparation Statique (Zone 1) vs Volatile `depth 0..1` (Zone 3) ; *Epoch Pinning* sur K tours et *swipes* (100 % hit KV sur régénération) ; ghosting aligné sur TTL. |
| **H1 — Quick Wins RP** | **H1.3 Ancrage Verbatim hybride (`key_quotes` + résolution brute)** | 3–4 j | +40–100 tokens à l'extraction ; +0–250 tokens injectés sur top-2 | **Moyen** (schéma 1.5 rétrocompatible) | Champ `key_quotes` (≤ 2 citations courtes verbatim) + résolution à la volée des messages bruts `source_window_start..end` pour les top-2 hits ou questions de citation. |
| **H2 — Évolutions mémoire RP** | **H2.1 Supersession bi-temporelle (`valid_to_msg`, `supersedes`)** | 1–2 sem. | +1 mini-appel uniquement sur événements mutateurs ; élimine les vieux distracteurs | **Moyen à Élevé** | Schéma 1.5 avec `valid_from_msg`, `valid_to_msg`, `superseded_by`, `state_domain` ; passe `ADD/SUPERSEDE/NOOP` à l'écriture + *Dreaming* hors-ligne + sync `Story State` & `Entity-Lore`. |
| **H2 — Évolutions mémoire RP** | **H2.2 Filtrage épistémique (`witnesses` / `known_by`)** | 1–2 sem. | **0 appel LLM** au retrieval ; supprime les fuites omniscientes multi-PNJ | **Moyen** | Extraire `witnesses` et `epistemic_scope` (`public`/`private`/`secret`) ; propager `known_by` sur `revelation` ; modes Strict ou Tagged (`Kael DOES NOT KNOW THIS`). |
| **H2 — Évolutions mémoire RP** | **H2.3 Hiérarchie Scène -> Arc -> Saga & Curation UI** | 2 sem. | 1 appel LLM par arc de 50–100 msgs | **Faible à Moyen** | Nœuds `record_level: 'arc' | 'saga'` pour `bigger_plot`/`why` ; *Chunk Visualizer v2* (Merge, Split, Pin, Mark Superseded, View Source, Undo). |
| **H2 — Évolutions mémoire RP** | **H2.4 Transition WebView hybride sans Qdrant** | 1 sem. | < 20 ms en JS/Worker jusqu'à 10k événements | **Faible** | Implémenter `listChunks` filtré et `hybridQuery` JS dans `Standard` pour débloquer `StoryArc`, `LoreBase`, `Entity-Lore` et `AgentMode` sans Qdrant externe. |
| **H3 — TauriTavern & Recherche** | **H3.1 Backend hybride natif Rust + ONNX `ort`** | 3–4 sem. (hôte Tauri) | **Latence < 5 ms**, multi-cœurs, zéro Docker/Qdrant externe | **Très propre** (nouveau `VectorBackend`) | Embarquer `qdrant-edge` (ou `sqlite-vec + FTS5`) et `ort` côté hôte TauriTavern derrière `/api/vector-hybrid/*`, auto-détecté tout en gardant Qdrant Local/Cloud intact. |
| **H3 — TauriTavern & Recherche** | **H3.2 Harnais d'évaluation RP in-UI (`RP Recall Lab`)** | 1–1,5 sem. | Nul en génération (rejeu pur < 5 s) | **Très faible** (`vecttauri/` + `diagnostics/`) | 20–50 sondes rejouées sur le chat réel (Recall@K, MRR, Obsolescence, Fuites épistémiques, Abstention) avec comparateur A/B Avant/Après. |
| **H3 — TauriTavern & Recherche** | **H3.3 Rétroaction RMM & *Dreaming* sur inactivité** | 1 sem. | Asynchrone (exécuté hors génération) | **Très faible** (`vecttauri/`) | Suivre `hits_useful / retrievals` sur les citations réelles de réponse pour rétrograder les distracteurs et consolider pendant les pauses de session. |

### Ordre d'exécution recommandé

1. **Corriger d'abord les P0/P1 (`H0`)** : restaurer `Last Retrieval`, sortir `Core Facts` et `Story State` de `core/`/`backends/`, réparer `checkQdrantBackend` + Qdrant Cloud et fermer les derniers scans à `50 000` points.
2. **Débloquer le gain immédiat en partie RP (`H1`)** : déployer le trio **Budget tokens strict + Architecture KV-Cache 3 zones + Ancrage Verbatim (`key_quotes`)**, qui améliore directement la cohérence littéraire tout en réduisant drastiquement le coût API.
3. **Résoudre la durée extrême > 3 000 messages (`H2`)** : introduire la **supersession bi-temporelle**, le **filtrage épistémique (`witnesses`/`known_by`)** et la **curation hiérarchique dans le Database Browser**, puis lever la barrière Qdrant côté WebView (`H2.4`).
4. **Ancrer l'avantage structurel de TauriTavern (`H3`)** : embarquer un moteur hybride natif Rust (`qdrant-edge` ou `sqlite-vec + FTS5` + `ort`) et valider chaque itération sur le harnais **RP Recall Lab**.
