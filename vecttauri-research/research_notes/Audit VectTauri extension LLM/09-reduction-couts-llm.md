# 09 — Choix déterministes pour réduire les coûts LLM

**Domaine 9 (cœur de la demande) — audit lecture seule, 2026-12-12.**
Périmètre : tous les appels LLM (chat-completions + décisions Jev) et embeddings
démarrés par l'extension, leurs déclencheurs, modèles par défaut, plafonds de
tokens, timeouts, retries, caches existants ; puis propositions de mécanismes
**déterministes** (gates, hashes, seuils mesurables, budgets durs) classées par
ROI. Aucun code modifié pour cet audit.

Méthode : lecture du code source (`src/`, 331 fichiers JS), comptage des
constantes de prompt (caractères/4 ≈ tokens, signalé comme estimation), et
réutilisation des seuls chiffres mesurés présents dans le code (passe de liens
StoryArc, fixture de pick LoreBase). Il n'existe **aucune télémétrie runtime**
dans le repo : toutes les économies ci-dessous sont des **modèles chiffrés**
(formules + hypothèses explicites), pas des mesures utilisateur.

---

## 0. Résumé exécutif

1. **Le coût dominant est l'extraction EventBase en fenêtres de 2 messages.**
   Le prompt fixe mesure ≈ **3 500 tokens** (`prompts-i18n.js` :
   règles 11 462 car. + langue 1 067 + exemple 1 017 + pied ≈ 13 800 car.),
   répété à chaque fenêtre alors qu'en auto-sync une fenêtre = 1 tour
   (`eventbase_autosync_window_turns: 1`, `src/index.js:301`). Soit, pour
   100 tours (200 messages) : 100 appels, ≈ 350 k tokens d'entrée fixes,
   avant même l'extrait. C'est le premier gisement (fenêtres adaptatives /
   batching, §3-R3).
2. **Par tour de génération, 2 appels LLM systématiques quand tout est activé**
   côté lecture : routeur StoryArc **ou** planner AgentMode (1 appel/tour,
   aucun gate déterministe avant), + pick LoreBase (Jev ou Luna, 1 appel/tour).
   Le pre-search EventBase ne coûte que des embeddings (2 textes, cachés).
   Les deux appels « lecture » ont des gates déterministes possibles à fort
   rendement (R2, R7).
3. **Aucun budget LLM dur n'existe.** Le seul frein est un rate-limit de
   débit (`generation_rate_limit_calls`, défaut **0 = désactivé**,
   `src/index.js:151`). L'usage (tokens prompt/complétion/cachés par appel)
   est déjà remonté par `reportLlmCallFinished`
   (`llm-provider-call.js:318-327`, `llm-call-report.js:119-126`) mais
   **n'est consommé qu'en externe** via l'événement PublicAPI
   (`public-api.js:349`) : aucun compteur interne, aucun plafond par
   feature. Un ledger interne est donc le prérequis à effort faible (R4).
4. **Les retries sont le poste de pire-cas non borné** : extraction ×3
   (passes de renvoi), clés LoreBase ×3/entry, liens StoryArc jusqu'à
   ~12 appels par lot de 5 en fallback, embeddings d'insertion ×4
   (retry) × hedge concurrent ×3 (workflow). En régime normal ils coûtent 0 ;
   en panne fournisseur ils multiplient la facture d'échecs.
5. **Trois mécanismes existent déjà et prouvent le pattern** : cache
   embedding exact SHA-256 + single-flight (`embedding-cache.js`, 256 entrées),
   réutilisation de la recherche au swipe/regenerate
   (`eventbase-search-reuse.js`, TTL 5 min — mais **côté EventBase
   seulement, LoreBase repaye son pick à chaque swipe**), pré-filtrage par
   recherche vectorielle avant Jev au-delà de 100 entrées
   (`lorebase-jev-core.js:19,131-142` — mais **pas à ≤100 entrées**, cas le
   plus fréquent).

Gain total réaliste (features toutes activées, hypothèses §2) :
**−45 à −65 % des tokens LLM entrants** et **−35 à −55 % des appels** en
régime courant avec R1+R2+R3+R5+R6+R7, sans changer aucun modèle ni aucun
prompt « qualitatif ».

---

## 1. Cartographie des appels LLM et embeddings (file:ligne)

### 1.1 Plomberie commune (unique point d'émission chat)

| Élément | Emplacement |
|---|---|
| `postChatCompletion()` — seul émetteur chat-completions (manuel OpenRouter/vLLM via proxy ST, ou profil de connexion ST) | `src/features/llm-provider/llm-provider-call.js:265` (fetch manuel `:370`, profil `:498`) |
| Rapport de fin d'appel (feature, modèle, durée, outcome, `usage{prompt,completion,total,cached}_tokens`) | `llm-provider-call.js:318-327,552-559` ; features énumérées `llm-call-report.js:14-19` (`eventbase`, `lorebase`, `storyarc`, `agent`) |
| Forme de requête (température, `max_tokens` vs `max_completion_tokens`, `reasoning_effort` ; défaut `none` = thinking désactivé) | `llm-provider-call.js:201-217` (`resolveModelParameterStyle`) |
| File d'attente par connexion + rate-limit débit (défaut 0=off) | `model-call-queue.js:22,46-62` (`CALLS_KEPT_FOR_REPLIES=4`) |
| Résolution provider/modèle par consommateur | `llm-connection.js:34-70` |
| Test de connexion générique (prompt fixe « Reply OK », plafond 1 024 tok, 60 s) | `connection-test.js:9-14,26-42` |

**Constat transverse** : `postChatCompletion` ne retry **jamais** lui-même ;
chaque consommateur a sa politique (ou aucune). Aucun cache de réponse LLM
n'existe côté client (seul le prompt-cache *fournisseur* est exploité —
cf. §1.4). Le prix OpenRouter est lisible programmativement
(`openrouter-model-price.js:21`), utilisé pour les estimations affichées
(liens, read-again) mais jamais pour router/aiguiller.

### 1.2 Appels LLM de production

#### A. Extraction EventBase — par fenêtre (le poste n°1)

- **Qui/quand** : `extractEvents()` (`eventbase-extractor.js:388`, appel
  `:189-201` via `_requestExtraction`), pilotée par
  `runEventBaseIngestion` (`eventbase-workflow.js:241`) : auto-sync avant
  chaque réponse (fenêtres complètes seulement, `:370-373,377-378`) et
  vectorisation manuelle/backfill.
- **Fréquence** : `fenêtres = messages / pas`, `pas = taille − overlap`
  (`eventbase-workflow.js:284-290`, grille `eventbase-window-grid-core.js:26-29`).
  Défauts : taille **2 messages**, overlap 0 (manuel, `index.js:295-296`) ;
  auto-sync **1 tour = 2 messages** (`index.js:301`). Concurrence 3 fenêtres
  par lot (défaut `:241`), pipeline extract↔insert (~35 % de temps gagné, `:299-307`).
- **Modèle** : `chat_model` (défaut `''`, `index.js:231`) sur le provider
  choisi Core (profil par défaut). **Pas de modèle par défaut** : l'utilisateur
  configure. Partagé avec StoryState (même connexion).
- **Tokens** : entrée = prompt fixe ≈ **3 500 tok** (mesuré ci-dessus ;
  l'estimateur `extractionInputTokensOf`, `eventbase-read-again-core.js:50-53`,
  calcule exactement `fenêtres × promptTokens + texte × taille/pas`) +
  extrait (2 messages nettoyés) + bloc reasoning plafonné à **600 caractères/
  message** (`eventbase-extractor.js:51,413`). Sortie : plafond
  `eventbase_max_tokens` défaut **2 048** (`index.js:293`, fallback code 4 096
  `extractor:57`), `max_events_per_window` défaut **3** (`index.js:342`),
  température 0,2, timeout 60 s (`index.js:294`).
- **Retries** : passes de renvoi internes : les fenêtres échouées sont
  renvoyées jusqu'à **2 passes supplémentaires** (backoff 5 s/10 s,
  `eventbase-workflow.js:52,1040-1064`), sauf si la fenêtre était déjà sur le
  registre « unfinished » au départ (1 envoi/run, `:819-824`). Les erreurs
  fatales (auth/modèle/connexion) stoppent le run (`extractor:88-102`).
- **Caches/gates existants** : empreintes de fenêtres persistantes
  (hashes de messages normalisés, `eventbase-message-hash.js:38-56`) —
  une fenêtre déjà extraite n'est jamais repayée ; quick-exit auto-sync
  (`workflow:370-373`) ; *settle lag* (le dernier tour swipeable n'est pas
  extrait, `index.js:302-310`) ; fenêtre vide → skip sans appel
  (`extractor:422-425`, seul gate pré-LLM actuel, trivial) ;
  events < importance 3 jetés **après** paiement LLM
  (`index.js:341`, filtre `workflow:698-704`).
- **Usage perdu** : `_requestExtraction` retourne le texte seul
  (`extractor:206`) ; `usage` n'alimente que le rapport externe. Le taux de
  prompt-cache fournisseur sur l'extraction n'est donc jamais journalisé
  (contrairement au pick LoreBase, cf. E).

#### B. StoryState (VectTauri) — compaction LLM incrémentale

- **Qui/quand** : `onExtractionRun` (`story-state.js:627-647`), compteur de
  fenêtres persisté : 1 appel toutes les `story_state_update_every` fenêtres
  (défaut **3**, `index.js:462`) ; rebuild manuel complet par chunks
  (`takeBackfillChunk`, `story-state.js:464-476`) ; rebuild auto seulement si
  la note est vide après ingestion manuelle (`:663-679`).
- **Fréquence** : ≈ 1 appel / 3 fenêtres d'extraction = ~1 appel / 3 tours en auto-sync.
- **Modèle** : même connexion que l'extraction EventBase (feature déclarée
  `eventBase` dans le rapport, `story-state.js:295` — **les tokens StoryState
  sont donc comptés dans le seau eventbase**).
- **Tokens** : prompt fixe ≈ 400 tok (`story-state-prompts.js:31-63`) +
  note précédente (≤2 000 car. défaut) + messages frais plafonnés :
  30 messages, 1 200 car./message, **14 000 car. total** (`story-state.js:58-60,333-344`).
  Sortie plafond 1 000 tok (défaut, `index.js:464`), timeout 60 s.
- **Retries** : aucun. Garde-fous qualité : réponse suspecte (<30 % de la
  note si >300 car.) rejetée (`:147-151,417-420`), verrou/édition concurrente
  respectés (`:422-429`), 1 update/chat en vol (`:346,369`).

#### C. Planner AgentMode — 1 appel/tour, en parallèle du pre-search

- **Qui/quand** : `_searchPlannedQueries` (`agentic-retrieval.js:277-492`),
  lancé en `Promise.all` avec le pre-search (`:198`) si mode actif + backend
  Qdrant. **Aucun gate** : ni longueur du message, ni suffisance du pre-search
  ne sont testés avant l'appel (seul le cas « pas de connexion » court-circuite, `:281-286`).
- **Modèle** : `agent_model`, hérité du modèle EventBase si vide
  (`inherited-connection.js`, `:741-753` ; défauts `index.js:427-429`).
- **Tokens** : système fixe ≈ **1 700 tok** (header 4 578 car. + exemples
  2 172 car., `prompts-i18n.js:181-254,462-513`) + tours récents : profondeur
  défaut 3 (1–50, `index.js:436`), chaque tour tronqué à **3 500 car.**
  (`agentic-retrieval.js:932,938-952`). Sortie : plafond défaut **2 000 tok**
  (`constants.js:92`, réglable 256–32 000), requêtes validées/dédupliquées
  exactes puis plafonnées à 6 (`:971-986`, défaut `index.js:437`).
  Timeout planner 30 s (`constants.js:76`).
- **Fanout** : chaque requête validée = 1 embedding + 1 recherche/collection
  (`:428-467`), topK = 2× topK EventBase (`:407`). Les embeddings passent par
  le cache exact (§1.3).
- **Retries** : aucun (échec → pre-search seul, `:358-366`).

#### D. StoryArc — routeur (1/tour), thread-pick et block-cut (conditionnels)

- **Routeur** : `_routeStoryQuestion` (`agentic-retrieval.js:580-609`), lancé
  en parallèle du pre-search (`:125-127`). Seul gate actuel : question vide →
  forme `scene` sans appel (`:586`). Système court (~250 tok,
  `story-arc-core.js:172-181`) + 2 derniers tours (tronqués 3 500 car.).
  Plafond sortie **9 000 tok** par défaut (`constants.js:101`, partagé par
  tous les appels StoryArc), timeout = celui du planner (30 s, `:525`).
  Modèle : *link model*, défaut **`openai/gpt-6-luna`**
  (`index.js:423`), reasoning effort = celui du Core (`:629-634`).
- **Thread-pick** : uniquement si forme ∈ {chain, why, bigger_plot} **et**
  liens utilisables (`story-arc-retrieval.js:347`) ; effort `low` (`:620-622`).
  Entrée : liste des threads (préfixe stable conçu pour le prompt-cache,
  `story-arc-core.js:253-267`).
- **Block-cut** : uniquement si bloc > lignes gardées
  (`isBlockCutNeeded`, `story-arc-retrieval.js:271` ; `story-arc-core.js:513-515`) ;
  tournée ordinaire (`scene`) = coupe par **règle fixe, zéro LLM**
  (`agentic-retrieval.js:136-145` — bon modèle du genre, déjà en place).
- **Retries** : aucun ; tout échec retombe sur pre-search/règle fixe (`:524-566`).

#### E. Liens StoryArc — passe par lots de 5 événements

- **Qui/quand** : `_linkEvents` (`story-arc-links.js:175-286`) — passe manuelle
  « Regenerate links » (événements non décidés seulement sauf relink,
  `:406`) ; auto-liens des nouveaux événements après ingestion si la
  collection a déjà eu une passe et ≤50 nouveaux (`:70,464-512`) ; re-liens
  après « read again » (`:534-576`).
- **Modèle** : link model (défaut Luna, ci-dessus), effort = défaut du modèle
  (`resolveStoryLinkLlmConfig`, `agentic-retrieval.js:763-777`).
- **Tokens — seul chiffre mesuré du code** : **1 810 tok entrée / 320 tok
  sortie par événement**, 6,24 s/événement à 8 parallèles, mesuré sur une
  passe de 1 437 événements (`story-arc-links-core.js:74-78`) ; estimateur
  `estimateStoryLinkPass` (`:101-111`). Candidats LLM : 10 plus proches par
  vecteur stocké + 3 récents (`:53-55,253-256`) — **aucun embedding payé**
  pour la passe manuelle (vecteurs stockés relus) ; le chemin « nouveaux
  événements » paie 1 recherche (donc 1 embedding, pool 40) par événement
  (`links.js:491-500`).
- **Retries — le pire cas du repo** : lot essayé **2 fois** (`:66,140-152`),
  puis fallback **par événement ×2 essais chacun** (`:247-258`), plus
  re-décision individuelle des entrées manquantes (`:268-272`) : jusqu'à
  ~2 + 5×2 = **12 appels pour 5 événements**. Arrêt après 10 échecs
  consécutifs (`:68`) ou modèle invalide.
- **Cache** : décision stockée sur le point (`story_links`) ; une passe ne
  repaye que les non-décidés. Aucun mémo par hash événement+ candidats.

#### F. LoreBase pick par réponse — 1 appel/tour (deux moteurs)

Déclenchement commun : `prepareLoreForReply` (`lorebase-reply.js:407-422`)
à chaque génération de type réponse (normal/swipe/regenerate/continue/
quiet-to-loud), jamais en dry-run ni sur slash-commands seules.
Scène = **6 derniers messages sans plafond caractères**
(`lorebase-scene-core.js:8,41-43`).

- **High Accuracy (Luna)** : `loreForReply` (`lorebase-reply-core.js:295-323`).
  Entrée = système + **table des matières complète** (titre+clés+description
  de *chaque* entrée sélectionnée, `lorebase-pick-core.js:58-98`, placée en
  fin de système pour le prompt-cache fournisseur) + scène + instructions.
  Sortie plafond 9 500 tok (1 500 + 8 000 d'allocation thinking, `:20-21`),
  effort `low` (mesuré nécessaire, `:22-23`), timeout 30 s (`:49`).
  Repère présent dans les tests : prompt 15 070 tok dont 10 141 cachés
  (67 %) — fixture, pas télémétrie. Le partage caché est journalisé
  (`pickCacheShare:271-277`, log `lorebase-reply.js:237-240`).
  **Aucun pré-filtrage** : 200 entrées = 200 lignes lues à chaque tour.
- **Fast & Cheap [Jev] (décisions)** : `loreForReplyByJev`
  (`lorebase-jev-core.js:124-152`). 1 appel décisions par tour via Similharity
  ou le shim WebView (`lorebase-jev.js:64-100`, route `:78-83` ; timeout 30 s).
  Entrée = état (scène) + **1 question par entrée** (titre+clés,
  `jev-core:52-57`). Au-delà de **100 entrées**, pré-pool par recherche
  vectorielle (2 textes : dernier message + précédent, 1 batch embedding,
  `lorebase-vectors.js:284-303`) plafonné à `POOL_SEATS=100` ; **à ≤100
  entrées, Jev est interrogé sur toutes, à chaque tour**. Seuil de pick
  0,25 (`jev-core:16`). Modèle = profil Jev (`jev-latest` ou
  `gemini-decision-1`, `lorebase-jev.js:45-47`), coût rapporté en
  `inputTokens`/`usd` (`:95-99`). Pas de retry ; échec = aucune lore ce tour.

#### G. Écriture des clés LoreBase — 1 appel/entrée (×3 au pire)

- `askForKeys` (`lorebase-keys.js:175-192`) via `askOnLoreBase`
  (`lorebase-connection.js:109-117`) : entrée = texte complet de l'entrée +
  système court ; sortie plafond **11 000 tok** (3 000 + 8 000 thinking,
  `lorebase-keys-core.js:19`), effort = défaut modèle (`:23`), timeout 30 s.
  Nombre de clés demandé ≈ tokens/150, min 6 (`:83-85`).
- **Retries : jusqu'à 3 asks** par entrée si réponse illisible/échec (`:178-190`).
- **Déclenchement** : à la demande (Generate keys, sélection, régénération) —
  jamais automatiquement par tour. **Dédup existante** : les entrées ayant
  déjà des clés stockées sont sautées (`lorebase-keys.js:265`), concurrence
  6 par défaut (1–8). Modèle : modèle LoreBase (défaut Luna sur
  OpenRouter/vLLM, `index.js:268`).

#### H. Entity-Lore — name-check batché + 1 appel/entité (+ notes par tranche)

- **Qui/quand** : run manuel ou déclenché par seuils d'événements
  (écriture à 10 événements nommés par défaut, catch-up tous les 30,
  `entity-lore-core.js:38-40`). Appels sur la connexion LoreBase en texte
  libre (`askTextOnLoreBase`, `lorebase-connection.js:130-133`).
- **Name-check** : 1 appel pour tous les noms dus (titres de toutes les
  entrées + 1 ligne d'événement/candidat, `entity-lore-prompts.js:86-114`),
  plafond 10 000 tok, effort `low` (`entity-lore.js:109`) ; **2ᵉ appel**
  conditionnel seulement si des noms « named » existent et que d'autres
  livres ont des clés auteur (`:839-845`).
- **Entrée d'entité** : 1 appel/entrée due dont `eventsToRead` non vide
  (gate `entity-lore.js:957-960`) ; si les lignes d'événements dépassent une
  tranche de **30 000 tokens estimés** (`entity-lore-core.js:48,821`),
  1 appel de notes **par tranche** (séquentiel) + 1 appel final
  (`entity-lore.js:1035-1048`). Plafond 14 000 tok/appel, effort défaut
  modèle, timeout **180 s** (`entity-lore.js:106,110,737`).
- **Cascade après écriture** : clés+vecteurs manquants du livre
  (`writeMissing`) puis **régénération des clés des entrées mises à jour**
  (`:1162-1165`) — donc jusqu'à +1 appel de clés (×3 au pire) par entité
  catch-up/rewrite. Pas de retry au-delà de celui des clés.

#### I. Appels annexes (à la demande, volumes faibles mais non bornés)

| Appel | Emplacement | Coût |
|---|---|---|
| Test de connexion (chaque bouton Test de chaque consommateur) | `connection-test.js:26-42` ; wrappers `extractor:331`, `agentic:787,801`, `lorebase-connection:173`, embeddings `connection-rows.js:206` | 1 petit appel (plafond 1 024 tok) ou 1 embedding par clic ; modèle thinking peut brûler le plafond |
| Test Jev | `lorebase-jev.js:108-114` | 1 appel décisions factice |
| Diagnostics production (embedding + insert + query de test) | `production-tests.js:134,205,307` | ~3 embeddings manuels |
| API publique (autres extensions) | `public-api-lorebase.js:453-474` etc. | réutilise les fonctions ci-dessus ; aucun plafond propre |

### 1.3 Embeddings

Deux familles de chemins, derrière `vector-api.js` :

**Requêtes (lecture)** — `getQueryVector` (`vector-api.js:695-705`) et
`getQueryVectors` (`:739-746`) :
- **Cache exact** SHA-256 du texte trimé + provider/modèle/endpoint/dimension,
  LRU **256 entrées**, single-flight concurrent (`embedding-cache.js:29,61-78,176-322`).
  Rate-limit débit par connexion (`vector-api.js:103-118`, défaut 60/min).
- **Retry : 1** après 1 s (`:707-728`), sauf erreur de config/annulation.
- Volumes par tour : EventBase embarque `keywordQuery` + `searchText`
  découpés en pièces (plafond `eventbase_max_search_pieces` défaut 4,
  `index.js:346` ; pièce = `searchPieceTokens` du provider : 500 pour
  llama.cpp/KoboldCPP, 2 000 Ollama, 4 000 Transformers, 6 000
  OpenRouter/Custom/vLLM — `providers.js:33-118`), **chaque pièce embeddée une
  fois** puis réutilisée par toutes les collections
  (`eventbase-retrieval.js:719-745`). Archives : mêmes pièces, hitting le
  même cache si texte identique (`:386-398`). StoryArc recette : pièces de la
  question/subjet (`story-arc-retrieval.js:126`). AgentMode : 1/query
  (≤6/tour). LoreBase-Jev >100 : 1 batch de 2 textes/tour.
  LeSummarizer/CoreFacts/ghosting ne paient aucun embedding (listes directes).

**Insertions (écriture)** — `insertVectorItems` (`vector-api.js:452-579`) :
- Batch **50 textes/requête** (remote, défaut `index.js:155`) ou **1**
  (sources locales GPU, `:466-476`). Aucun cache client côté insert
  (le shim builtin passe même `skipCache:true`,
  `builtin-qdrant.js:645` ; le chemin plugin embedde côté serveur).
  Déduplication seulement par point Qdrant (hash d'`event_id`,
  `eventbase-store.js:457`) : un même texte ré-extrait est ré-embeddé.
- **Retries empilés** : `retry()` **4 tentatives** (délais 5 s/8 s/8 s,
  `constants.js:120-134`) autour de chaque batch, avec **hedge concurrent**
  jusqu'à 3 requêtes dupliquées lancées à 15 s d'intervalle
  (`vector-api.js:198-353,487-497` ; défaut `index.js:376`) — les perdants
  peuvent être facturés côté serveur (commentaire `:160-162`). Par-dessus,
  le coordinateur EventBase réessaie l'insert **3 fois** (`workflow:763-807`)
  en sautant les erreurs hedge-fatales/config. Pire cas théorique rapide :
  4 × 3 = 12 requêtes/batch ; pire cas « stall » : borné par le hedge-fatal.
- Volumes : 1 texte embeddé par événement stocké
  (`buildEmbedText`, `eventbase-schema.js:310-322`, ~150–400 tok) ;
  par passage LoreBase (`lorebase-splitter`, seuls points manquants/hors
  modèle courant sont envoyés, `lorebase-vectors.js:380-411`) ; imports et
  forks portant leurs vecteurs = 0 embedding (`builtin-similharity.js:361-369`).

**Modèles par défaut** : OpenRouter `openai/text-embedding-3-large`
(`index.js:159` — le plus gros/pas le moins cher de sa famille),
Ollama `mxbai-embed-large` (`:165`), ElectronHub `text-embedding-3-small`
(défaut builtin, `builtin-embedding.js:170`), Transformers local sinon.
Contrainte dure : un modèle = une dimension = **une collection ne peut pas
mélanger les modèles** — tout routing doit se décider à la création.

### 1.4 Caches et réutilisations existants (à ne pas reproposer)

| Mécanisme | Portée | Limite |
|---|---|---|
| Cache embedding exact 256 LRU + single-flight | requêtes (+ WebView hors `skipCache`) | pas les inserts plugin/serveur |
| Réutilisation recherche swipe/regenerate (`eventbase-search-reuse.js`, clé = empreinte chat + textes + collections + settings scalaires, TTL 5 min, epoch d'invalidation) | **EventBase + planner + routeur** (le `turnSearch` entier) | **pas le pick LoreBase** (tourne en parallèle, `prepareLoreBesideRetrieval`, `lorebase-reply.js:462-472`) ; 1 seule entrée |
| Registre de fenêtres extraites / unfinished (empreintes persistantes) | extraction | par collection ; invalidé par `read again` |
| Clés/vecteurs LoreBase stockés (skip si présents) | génération de clés, vecteurs, imports | par uid, pas par hash de contenu |
| Prompt-cache fournisseur (TOC en fin de système, sélections d'abonnés) | pick LoreBase (partage journalisé), thread-pick | dépend du fournisseur ; non mesuré pour extraction/planner routeur |
| Décisions StoryArc stockées (`story_links`), passe = non-décidés | liens | — |
| Pool Jev prélilé par recherche >100 entrées | Jev | inactif ≤100 |
| Fallbacks déterministes : coupe par règle (tournée ordinaire), recyclage sans liens (`selectWithoutLinks`), pre-search si planner/routeur en échec | lecture | modèle du « zéro-LLM partiel » (§5) |

### 1.5 Modèle de coût de référence (100 tours, features actives)

Hypothèses explicites : 200 messages ; extrait moyen ≈ 900 tok/fenêtre ;
scène LoreBase ≈ 2 400 tok ; TOC LoreBase 80 entrées ≈ 2 600 tok de lignes ;
titres+clés Jev ≈ 45 tok/question. Ce sont des hypothèses de calcul, pas des
mesures — les formules sont celles du code.

| Poste | Appels /100 tours | Tokens entrée /100 tours |
|---|---|---|
| Extraction (100 fenêtres × (3 500 + 900)) | 100 (+ renvois échecs) | ≈ 440 000 |
| StoryState (33 × ~3 300) | 33 | ≈ 110 000 |
| Routeur StoryArc (100 × ~1 200) | 100 | ≈ 120 000 |
| (ou planner AgentMode : 100 × (1 700 + ~2 600 récents)) | 100 | ≈ 430 000 |
| Jev (100 × (2 400 + 80×45)) | 100 décisions | ≈ 600 000 (tarif décisions ≠ chat) |
| (ou pick High : 100 × ~15 000 fixture, ~2/3 cachés si fournisseur compatible) | 100 | ≈ 1 500 000 bruts / ~500 000 non-cachés |
| Liens (nouveaux événements, ~150 évts × 1 810) | ~30 lots de 5 | ≈ 270 000 |
| Embeddings requêtes (2–6 textes/tour, hors hits cache) | 200–600 textes | ≈ 100 000–300 000 tok embed |
| Embeddings inserts (~150 évts × ~250 tok) | ~3–150 requêtes selon batch | ≈ 40 000 tok embed |

Lecture : extraction, pick LoreBase et liens dominent les tokens chat ;
routeur/planner dominent le nombre d'appels par tour en lecture.

---

## 2. Principes de conception des propositions

- **Déterministe d'abord** : seuils sur quantités mesurables (tokens estimés
  par les utilitaires existants `searchTokens`/`estimatedTokens`, scores de
  recherche déjà produits, types d'événements déjà étiquetés, hash exacts).
  Aucune proposition ne repose sur « un meilleur prompt ».
- **Shadow avant enforcement** : chaque gate peut d'abord fonctionner en
  mode observabilité (décision journalisée, appel quand même effectué) —
  l'infrastructure de mesure (rapport d'appels, tester LoreBase,
  `debug.storyArc/agentic`) existe déjà pour comparer.
- **Fallback = comportement actuel dégradé propre** : chaque skip retombe
  sur le chemin déterministe déjà en place (pre-search, coupe par règle,
  sans-liens, note précédente), jamais sur un échec.

---

## 3. Propositions classées par ROI

Convention effort : **S** < 1 j, **M** 2–5 j, **L** > 1 sem (ordre de grandeur
de développement+tests dans ce codebase). « Gain » = réduction du poste
concerné, en régime courant sauf mention contraire.

### R1 — Étendre la réutilisation swipe/regenerate au pick LoreBase · **Immédiat · ROI maximal**

- **Principe** : même clé exacte que `eventbase-search-reuse.js` (empreinte
  chat + scène + signature TOC/livres + settings scalaires + epoch
  d'invalidation), appliquée au résultat `ReplyLore` (picks Jev ou Luna).
  La scène d'un swipe est *par construction* identique à celle du tour
  précédent (le message remplacé est exclu, `lorebase-scene-core.js:20-23`) :
  le pick est donc strictement le même calcul repayé.
- **Où** : `lorebase-reply.js:407-422,462-472` (`prepareLoreForReply`),
  réutiliser `shared/eventbase-search-reuse.js` (généraliser en
  `generation-reuse` à deux entrées ou une deuxième clé dans le module).
- **Économie** : **100 % des appels pick/Jev des swipes et regenerates**
  (et des « essaie un pick » répétés à scène inchangée). Part typique des
  RP (hypothèse 10–30 % des générations) → **−10 à −30 % des appels LoreBase**,
  −100 % sur le postinger le plus coûteux en tokens (TOC complet).
- **Risque/garde-fou** : quasi nul si la clé inclut livres/clés/vecteurs
  (epoch bump sur édition de livre, comme pour les collections). Métrique :
  compteur hits/miss déjà journalisable au `lifecycle`.
- **Effort** : **S**. C'est le mécanisme existant le plus rentable non appliqué.

### R2 — Gate déterministe avant routeur StoryArc **et** planner AgentMode · **Immédiat (shadow) puis enforcement**

- **Principe** : un détecteur pur (nouveau `shared/past-reference-core.js`)
  classant le message utilisateur en 3 zones à partir de signaux mesurables :
  (a) **sûrement scène** — pas de « ? », pas de mot de passé
  (remember/why/how did/first/last/before/ago + équivalents FR/JA/KR/ZH du
  module i18n existant), pas de pronom de parenté/référence (« your
  father »), aucun nom du casting connu (noms extraits des événements
  stockés + speakers + titres d'entrées, recherche par sous-chaîne comme
  `eventNamesSubject`, `story-arc-core.js:335-337`) → forme `scene` (StoryArc)
  ou skip planner (AgentMode) **sans appel** ;
  (b) **sûrement passé** — question + marqueur de passé ou nom du casting →
  recette avec sujet = nom détecté, routeur/planner sauté ;
  (c) **ambigu** → appel LLM actuel (comportement inchangé).
- **Où** : `agentic-retrieval.js:586` (routeur, à côté du shortcut existant),
  `:277-292`/_searchPlannedQueries (planner) ; casting via
  `listStoryEvents`/index de sujets déjà maintenu (`changedSinceLabels`).
- **Économie** : le routeur écrit lui-même que « la plupart des messages
  portent l'histoire en avant » (`story-arc-core.js:176`) → estimation
  **−60 à −85 % des appels routeur**, **−30 à −50 % des appels planner**
  (messages courts/génériques « continue », actions dialoguées), à tokens
  constants par appel restant. Sur 100 tours : ~70 appels routeur évités,
  ~40 planner évités.
- **Risque/garde-fou** : faux « scene » = perte de la recette, mais le
  pre-search + StoryState + CoreFacts restent (dégradation douce déjà
  prévue). Métrique obligatoire : mode shadow ≥ 1 semaine — taux
  d'accord gate↔routeur LLM sur les journaux `debug.storyArc` existants ;
  enforcement seulement si désaccord < seuil (p. ex. <2 % de faux-scene).
  Lexiques multilingues = coût principal (réutiliser les listes i18n).
- **Effort** : **M** (détecteur + lexiques + shadow). Gain immédiat en
  tokens dès le shadow terminé.

### R3 — Extraction : fenêtres adaptatives par budget de tokens (ou batching) · **Immédiat/Moyen, plus gros gisement**

- **Principe (variante A — recommandée, sémantiquement la plus simple)** :
  remplir la fenêtre jusqu'à un budget d'extrait (p. ex. ~2 500 tok estimés
  via `searchTokens`), frontières = tours/messages entiers, min 2 messages,
  max ~10 ; `max_events` et `max_tokens` de sortie mis à l'échelle du
  nombre de messages (actuel : 3 évts/2 048 tok fixes). Le prompt fixe
  (3 500 tok) est amorti sur 3–5× plus de contenu.
  **Variante B (batching)** : garder les fenêtres de 2 mais concaténer 3–4
  fenêtres dans **un** appel avec séparateurs étiquetés et tableau par
  fenêtre — préserve la granularité d'empreinte, perd l'isolation d'échec
  (fallback par fenêtre déjà éprouvé côté liens, `story-arc-links.js:247-258`).
- **Où** : grille de fenêtres `eventbase-window-grid-core.js:26-66`,
  dispatch `eventbase-workflow.js:377-378,604-656`, bornes lues dans
  `extractor:427,186` ; estimation existante `extractionInputTokensOf`.
- **Économie** : appels d'extraction **−60 à −75 %** (100 → 25–40 pour
  200 messages), tokens fixes **−210 à −260 k par 100 tours** dans le modèle
  §1.5 (−55 à −65 % des tokens d'entrée d'extraction ; l'extrait lui-même
  est payé une fois dans les deux cas, overlap 0). Variante B :
  −66 à −75 % du fixe, appels −66 à −75 %.
- **Risque/garde-fou** : (i) truncation par `max_events` → mise à l'échelle
  obligatoire ; (ii) rappel par fenêtre (événements noyés) → métrique :
  comparer événements/message et distribution d'importance avant/après sur
  chats fixtures, shadow en comptant les `[]` renvoyés (`extractor:489-492`)
  par taille de fenêtre ; (iii) sorties coupées au plafond → repli
  automatique sur fenêtres de 2 pour les fenêtres concernées (mécanisme de
  renvoi existant). La couche prompt-cache fournisseur peut déjà rabattre
  une partie du fixe : mesurer `cached_tokens` d'extraction (R4) avant de
  fixer l'objectif $.
- **Effort** : **M** (variante A) / **M-L** (variante B, parsing par fenêtre).

### R4 — Ledger interne + budgets durs par feature · **Immédiat, prérequis de mesure**

- **Principe** : brancher un agrégateur interne sur le listener existant
  (`setLlmCallFinishedListener`, `index.js:109`) : compteurs par feature
  (appels, tokens prompt/complétion/cachés, échecs) en mémoire de session +
  résumé `lifecycle` ; plafonds optionnels par feature/chat (appels et/ou
  tokens par fenêtre glissante) au-delà desquels la feature dégrade dans
  l'ordre sûr : planner→pre-search, routeur→`scene`, pick→picks BM25
  déterministes (§5), StoryState→note figée, liens→undecided, extraction→
  fenêtre reportée (unfinished existant). Journaliser aussi les compteurs
  de décision des gates R2/R3/R6 (fenêtres sautées, résultats `[]` LLM).
  Corriger au passage l'imputation StoryState→`eventbase` (`story-state.js:295`)
  pour un ledger par feature fidèle.
- **Où** : `llm-call-report.js:51-63,119-126`, `index.js:109` ;
  points de dégradation déjà tous prévus (fallbacks §1.4).
- **Économie** : 0 en régime normal (par construction) ; **−100 % de la
  dérive en incident** : extraction ×3, clés ×3, liens ×12, retries
  embeddings — les multiplicateurs de panne deviennent des postes bornés.
  Valeur principale : rend R2/R3/R6/R7 mesurables et réglables.
- **Risque/garde-fou** : aucun risque qualité si les plafonds sont
  opt-in/avertissants d'abord (mode « alerte seule » par défaut).
- **Effort** : **S-M**.

### R5 — StoryState : gate par types d'événements + alimentation depuis les événements structurés · **Immédiat**

- **Principe** : (a) ne déclencher la mise à jour que si les fenêtres
  écoulées contiennent au moins un événement de changement d'état
  (`location_change`, `character_state_change`, `item_acquired/lost`,
  `relationship_change`, `faction_change`, `death`, `promise_or_oath` —
  vocabulaire fermé `eventbase-schema.js:23-42`) **ou** un nom nouveau ;
  sinon accumuler `pendingWindows` (mécanisme déjà en place, `story-state.js:636-642`).
  (b) Alimenter le prompt avec les lignes structurées des événements de la
  période (summary/cause/result/champs, déjà extraits et payés une fois)
  plutôt que le texte brut plafonné à 14 000 car. — même pattern que
  Entity-Lore §H. Sélection déterministe : ordre chronologique, cap ~6 000
  car., priorité aux types ci-dessus.
- **Où** : `onExtractionRun`/`_runUpdate` (`story-state.js:380-410,627-647`) ;
  les fenêtres traitées sont connues du workflow (`windowsProcessed` + ids
  insérés) — leur type est dans les événements stockés.
- **Économie** : appels **−50 à −70 %** dans les chats voyage/dialogue
  (hypothèse : 30–50 % des fenêtres sans événement d'état) ; tokens/appel
  **−40 à −60 %** (brut 14 000 car. ≈ 3 500 tok → lignes d'événements
  ~1 500–2 000 tok). Compose avec R4 (le rebuild reste possible manuellement).
- **Risque/garde-fou** : note SITUATION possiblement périmée d'un lieu si le
  gate rate `location_change` — ce type est dans la liste toujours-inclusive,
  et les événements sont produits par le même LLM qui aurait alimenté la
  note : le risque est borné aux erreurs d'extraction elles-mêmes (déjà
  payées). Métrique : longueur d'avance de la note (fenêtres de retard
  max observées), plafond dur de retard (p. ex. forcer à 10 fenêtres).
- **Effort** : **S-M**.

### R6 — Liens StoryArc : gate déterministe « aucun lien plausible » + cap candidats · **Immédiat**

- **Principe** : avant l'appel, pour chaque événement : s'il n'a **aucun**
  candidat partageant un nom structuré (characters/locations/items/
  concepts — champs déjà stockés sur les points) **et** similarité cosinus
  max < seuil (vecteurs déjà lus, `nearestByVector` retourne déjà les
  similarités, `story-arc-links-core.js:229-243`) **et** pas de continuation
  de scène récente (les 3 récents déjà inclus), alors écrire
  `story_links=[]` **décidé** sans LLM. Pour les autres, plafonner les
  candidats aux partages de noms ou cosinus ≥ seuil (cap ~6 au lieu de 13).
  Le prompt dit lui-même que « no links » est la réponse fréquente et
  correcte (`links-core:49`).
- **Où** : `_candidatesFromStoredVectors` (`story-arc-links.js:321-325`),
  `_linkEvents` (`:214-232` — le chemin « zéro candidat → décidé sans appel »
  existe déjà), seuils à calibrer sur la passe mesurée (métriques de
  couverture `measureStoryLinkCoverage` déjà affichées).
- **Économie** : si 40–60 % des événements finissent sans lien (hypothèse à
  confirmer par `linkedCount/decidedCount` sur collections réelles), appels
  **−40 à −60 %**, tokens des appels restants **−30 à −45 %** (13→~7
  candidats ≈ 1 810 → ~1 100 tok/événement). Sur la référence du code
  (1 437 évts) : ~2,6 M → ~1,1–1,4 M tok entrée.
- **Risque/garde-fou** : faux « aucun lien » = thread cassé (les recettes
  retombent sur le pool de recherche, acceptable). Garde-fou : mode shadow
  (gate calculé, appel quand même fait, journal des désaccords), seuil
  cosinus choisi pour un taux de faux-négatifs mesuré <1–2 %.
- **Effort** : **S-M**.

### R7 — LoreBase : pré-filtrage systématique + early-exit par score décisif · **Moyen, gros gain si gros lorebooks**

- **Principe** : généraliser à ≤100 le pool vectoriel déjà construit pour
  >100 (`searchReplyPool`, 2 embeddings + recherche conjointe) :
  **force-include** des entrées dont titre/clés apparaissent verbatim dans
  la scène (même logique d'ancrage que `extractQueryKeywords`/anchor boost),
  union avec top-K BM25 local (titres+clés+descriptions déjà en mémoire de
  session, `lorebase-keys.js:40-43`) et top-K embedding, puis :
  Jev interrogé sur `min(entrées, max(25, pickVisé×4))` au lieu de 100 ;
  High Accuracy ne reçoit en TOC que les mêmes venues (structure TOC-en-fin
  préservée pour le prompt-cache). **Early-exit** : si le 1ᵉʳ score (BM25×
  embedding normalisés) dépasse un seuil **et** marge sur le 2ᵉ, injecter
  les picks déterministes sans appel (budget lore inchangé).
- **Où** : `loreForReplyByJev` (`jev-core:124-152`, abaisser/supprimer le
  seuil `POOL_SEATS` en fonction du nombre réel), `loreForReply`
  (`reply-core:295-304`) + `tableOfContents` (filtrée en amont),
  `searchReplyPool` (`lorebase-vectors.js:284-303`) promue au chemin commun.
- **Économie** : tokens du pick ≈ linéaires en entrées présentées.
  À 80–100 entrées : Jev questions 100→~30 = **−60 à −70 % des tokens
  d'entrée Jev** ; High TOC 200→40 lignes = **−80 % du prompt non-caché**.
  À <30 entrées : gain ~0 (le gate ne doit rien changer). Early-exit :
  −30 à −50 % des appels restants sur les tours « nom attendu » (spéculatif).
- **Risque/garde-fou** : rappel du pick (le risque historique qui a motivé
  Jev : pertinence sémantique latente invisible au BM25 — mitigé par
  l'union embedding). Métrique : le tester LoreBase enregistre déjà picks,
  rangs et notes Jev (`lorebase-reply.js:202-211,327`) → shadow obligatoire :
  mesurer les `yes>0,25` / picks Luna tombant **hors pool** ; enforcement
  sous seuil de perte <1 %.
- **Effort** : **M**.

### R8 — Planner AgentMode : early-exit « pre-search suffisant » + compaction déterministe des tours récents · **Moyen**

- **Principe** : (a) évaluer le pre-search **avant** le planner (il est
  rapide et ses embeddings sont cachés) : si topK plein avec scores
  ≥ seuil et marge, sauter le planner (le parallélisme actuel,
  `agentic-retrieval.js:198`, est le seul coût : la latence du planner quand
  il est nécessaire). (b) Compacter l'entrée planner : tours anciens
  tronqués aux lignes citées/nommées (entités connues + guillemets +
  première/dernière phrases) au lieu de 3 500 car./tour uniformes.
- **Économie** : appels planner **−40 à −70 %** selon le taux de tours
  « suffisants » mesuré en shadow ; tokens/appel **−30 à −60 %** quand les
  réponses sont longues (3 tours × 3 500 car. ≈ 2 600 tok → ~1 200 tok).
- **Risque/garde-fou** : perte des sièges planner ajoutés (le design garde
  tous les sièges du pre-search de toute façon, `:208-217`) ; métrique :
  sièges ajoutés/tour et leurs scores en shadow ; seuil réglé pour perdre
  <5 % des sièges ajoutés à score significatif.
- **Effort** : **M** (sérialisation partielle pre-search→gate).

### R9 — Mémoïsation par hash au-delà du cache embedding · **Immédiat situationnel**

- **Principe** : cache persistant (par collection) clé =
  SHA-256(prompt fixe-template hash + extrait normalisé + modèle +
  paramètres de sortie) → réponse parsée, pour : extraction (couvre
  `read again` de stretches inchangés, reprises après échec d'insert,
  backfill après reset de collection avec mêmes fenêtres),
  clés (hash du contenu d'entrée → clés, déduplique les entrées identiques
  multi-livres), et — en session seulement — planner/routeur par hash de
  (message + empreinte des tours récents + settings), là où la réutilisation
  de recherche complète ne s'applique pas (époque invalidée par une écriture
  sans rapport).
- **Où** : extraction — à côté du registre de fenêtres
  (`eventbase-store.js`, champs `source_message_hashes` déjà présents sur
  chaque événement) ; clés — `lorebase-keys.js:265` (étendre le critère de
  skip au hash de contenu) ; planner/routeur — `eventbase-search-reuse.js`.
- **Économie** : **100 % sur les fenêtres/appels répétés à l'identique**,
  0 % en régime auto-sync pur. Gain réel = scénarios de re-vectorisation,
  reprise, read-again (un read-again complet sur chat de 1 400 messages ≈
  700 fenêtres ≈ 3 M tok évitables si rien n'a changé).
- **Risque/garde-fou** : clé doit inclure modèle + template (un changement
  de modèle ne doit jamais servir une vieille réponse) ; jamais cacher les
  échecs. Risque qualité nul à clé exacte.
- **Effort** : **S-M**.

### R10 — Smallest-model routing par complexité mesurable · **Spéculatif ($), moyen**

- **Principe** : classer chaque appel par des features déjà calculées —
  tokens d'entrée estimés, nombre de noms nouveaux, présence de dialogue/
  combat (types détectés), longueur — et router : routeur/thread-pick/
  block-cut/name-check/planner simple → modèle économique configuré ;
  extraction courte/dialoguée, liens, pick High → modèle actuel.
  Prix comparés via `readOpenRouterModelPrice` (déjà branché sur
  l'extraction read-again/liens) pour afficher l'économie attendue.
  Prérequis : un 2ᵉ slot modèle optionnel par consommateur (« modèle
  simple ») — les connexions/profiles existent déjà.
- **Économie** : en tokens, **0** ; en $, le ratio de prix entre paliers
  (typiquement 3–10× entre luna-class et mini-class) appliqué à la part
  routée (hypothèse 40–70 % des appels de classification) → **−50 à −80 %
  sur le $ de ces postes**. Fortement dépendant du fournisseur/modèles
  choisis : à chiffrer avec les prix réels lus par l'outil existant.
- **Risque/garde-fou** : qualité du routage bas — métriques par poste déjà
  observables (taux de JSON illisible, accords gate R2, shadow picks R7) ;
  routage désactivable, défaut = modèle actuel.
- **Effort** : **M**.

### R11 — Embeddings : hedge adaptatif + plafond total de tentatives · **Immédiat, pire-cas**

- **Principe** : (a) piloter le hedge et les retries d'insert par la
  latence **mesurée** du fournisseur (les métriques `recordInsert/
  recordQuery` existent, `backend-registry.js`) : seuil de hedge =
  max(15 s, p95 mesuré) et hedge désactivé pour les petits batchs dont le
  p95 est < seuil/2 ; (b) **budget global de tentatives** par batch
  d'insert (compteur partagé entre retry() ×4 et le retry workflow ×3,
  p. ex. 6 requêtes max) au lieu du produit actuel (12) ; (c) dédoublonner
  les textes embeddés *identiques* dans un même insert (hash exact,
  y compris inter-livres LoreBase) avant envoi.
- **Où** : `vector-api.js:198-353,356-390,487-548`,
  `eventbase-workflow.js:761-807`.
- **Économie** : en régime sain ~0 ; en incident fournisseur, **−50 %
  des requêtes dupliquées payées** (hedges-perdants facturés) et borne
  dure sur le pire cas. (c) : −100 % des doublons exacts dans un batch
  (faible en régime, réel sur re-vectorisations partielles).
- **Risque/garde-fou** : un hedge trop tardif rallonge les stalls (c'est
  son but tradeoff) — métrique : durée d'insert p95 par provider déjà
  journalisée ; garder le bypass hedge-fatal actuel.
- **Effort** : **S**.

### R12 — Gate heuristique zéro-événement avant extraction · **Spéculatif, risque le plus élevé**

- **Principe** : ne payer l'extraction que si la fenêtre porte un signal
  d'événement : noms propres **nouveaux** vs casting connu, verbes de
  changement (lexique multilingue : arrive/part/meet/give/kill/find/
  promise/…) ou forme négative/chiffre/date, dialogue cité substantiel.
  Fenêtre sans aucun signal **et** courte (< ~400 car.) → enregistrée
  extraite-zéro-événement sans appel. **Shadow obligatoire** : le taux de
  fenêtres où le LLM répond `[]` est déjà observable (`extractor:489-492`) —
  c'est la vérité terrain du gate ; ne l'enforcer que si le gate prédit
  `[]` avec une précision ≥99 % mesurée.
- **Économie** : si 20–40 % des fenêtres RP sont du remplissage sans signal
  (hypothèse), appels d'extraction **−20 à −40 %** en plus de R3 — mais les
  deux se composent mal (R3 amortit déjà) : gain incrémental réel plutôt
  **−10 à −25 %**. À noter : le prompt actuel ordonne explicitement
  « la conversation ordinaire EST extractible » (`prompts-i18n.js:643-650`) —
  le gate contredit cette politique produit si mal réglé.
- **Risque/garde-fou** : **perte permanente** (fenêtre marquée extraite).
  Garde-fous : exigence de signaux cumulés nuls, fenêtre courte seulement,
  liste d'exceptions (toute citation, tout chiffre, tout nom nouveau force
  l'appel), métrique shadow = faux-zéro mesuré avant tout enforcement.
- **Effort** : **M** (lexiques multilingues = l'essentiel).

### R13 — `maxTokens` dimensionnés par la tâche (borne de sortie) · **Immédiat, gain d'échec**

- **Principe** : les plafonds actuels financent l'allocation thinking pour
  tous les cas : clés 11 000 tok pour ~6–40 clés courtes, entités 14 000,
  pick 9 500, StoryArc 9 000/appel, routeur inclus. Les rendre
  proportionnels : clés `3000 + allowance` où l'allowance thinking ne
  s'ajoute que si l'effort effectivement envoyé peut penser
  (`reasoningEffort=null/default` → allowance; `none` → 0, le code sait déjà
  détecter le budget brûlé, `llm-provider-call.js:145-160`) ; routeur et
  thread-pick plafonnés à ~1–2 k (réponses `{shape,subject}`/`{threads}` de
  quelques dizaines de tokens) ; block-cut proportionnel aux lignes.
- **Économie** : tokens **réels** ~0 quand le modèle ne pense pas ou répond
  court (facturation à l'usage) ; économie réelle = **les échecs** :
  une entrée à 11 000 tok qui brûle son plafond en thinking puis retry ×3 =
  33 000 tok perdus → ramenés à ~3 000–6 000. C'est un coupe-circuit, pas
  un gain de régime.
- **Risque/garde-fou** : commentaires du code (issues #18/#38) — un plafond
  trop bas sur modèle thinking = JSON tronqué = perte de fonction ; d'où
  le conditionnement à l'effort envoyé et un plancher (2 000 tok) + les
  compteurs R4 pour détecter les tronquatures (`_budgetSpentWithoutAnswerDetail`).
- **Effort** : **S**.

---

## 4. Feuille de route recommandée

**Vague 1 — immédiat, faible effort, risque nul/faible (semaines)**
1. **R4** ledger+compteurs (sans enforcement) — rend tout le reste mesurable ;
   journaliser le partage caché de l'extraction (usage déjà remonté).
2. **R1** réutilisation pick LoreBase au swipe/regenerate.
3. **R13** plafonds proportionnels conditionnés à l'effort envoyé.
4. **R11** budget total de tentatives d'insert + hedge adaptatif.
5. **R9** (partie extraction) mémoïsation par hash pour read-again/reprises.

**Vague 2 — gates shadow puis enforcement (le cœur du gain)**
6. **R2** détecteur passé/scène (shadow routeur+planner → enforcement).
7. **R5** StoryState par types d'événements + feed structuré.
8. **R6** gate liens cosinus+noms (shadow sur la passe : taux de
   faux-zéro-liens).
9. **R7** pré-filtrage LoreBase ≤100 + early-exit (shadow via tester).
10. **R3** fenêtres adaptatives par budget tokens (après mesure du
    prompt-cache extraction de R4 : si le fournisseur cache déjà >80 %
    du fixe, l'enjeu $ de R3 chute mais l'enjeu appels/latence demeure).

**Vague 3 — spéculatif / conditionnel**
11. **R8** early-exit planner (dépend des scores pre-search réels).
12. **R10** routing smallest-model (dépend des prix réels lus).
13. **R12** gate zéro-événement extraction (seulement si shadow ≥99 %).
14. **R9** (parties clés/planner) au fil de l'eau.

**Métriques de garde-fou communes** (toutes déjà partiellement journalisées) :
appels et tokens par feature/tour (R4), `cached_tokens` share par poste,
taux de `[]` d'extraction, taux d'accord gate↔LLM (R2/R6/R12), sièges
ajoutés perdus (R8), picks hors-pool (R7), retard de la note StoryState (R5),
couverture de liens (R6). L'infrastructure `llm-call-report` + tester
LoreBase + `debug.*` de retrieval couvre l'essentiel sans nouveau plumbing.

---

## 5. Mode « zéro-LLM » dégradé — inventaire (déjà faisable à ~80 %)

Composants **sans aucun appel LLM** déjà présents ou trivialement
déterministes ; un interrupteur global « mode économique » ne ferait que
les composer :

| Fonction | Chemin normal | Dégradé zéro-LLM (existant ou trivial) |
|---|---|---|
| Retrieval EventBase | embedding + rerank | BM25 local sur textes stockés (`bm25-scorer.js`, `extractQueryKeywords` 30–70 mots-clés), sparse natif Qdrant ; réutilise les chunks déjà listés |
| Planner / routeur | 1 appel/tour | sauté → pre-search (fallback actuel) ; coupe par règle déjà en place |
| Recettes StoryArc | walk sur liens | `selectWithoutLinks` (pool + règles temporelles) |
| Liens | appels par lot | non-décidés (les recettes retombent sur sans-liens) |
| Pick LoreBase | Jev/Luna | clés natives SillyTavern (les entrées non sélectionnées restent décidées par ST) ou picks BM25 sur titres+clés dans le lore budget (fonction `withinLoreBudget` inchangée) |
| StoryState | rewrite LLM | note figée, ou note-template déterministe depuis les derniers événements structurés (section SITUATION = dernier `location_change`) |
| Extraction | LLM/fenêtre | **aucune** — les fenêtres restent unfinished (comportement actuel en panne) ; c'est le seul poste sans substitut déterministe de qualité |
| Clés / Entity-Lore | LLM | différés (entrées existantes inchangées) |
| Embeddings requête | provider distant | mode BM25-only ci-dessus (0 embedding) ou provider local déjà supporté |

Économie du mode : **100 % des appels LLM**, et les embeddings si BM25-only.
C'est un plancher de coût et un mode résilience, pas une recommandation
par défaut (perte de qualité extraction/pick assumée).

---

## 6. Limites de cet audit

- Aucune télémétrie d'usage réelle dans le repo : les % sont des modèles
  (formules du code × hypothèses de distribution explicitées §1.5/§3),
  à recalibrer avec R4 sur des chats réels.
- Le gain $ dépend du prompt-cache fournisseur (non mesuré pour
  extraction/planner ; fixture LoreBase ~67 % cachés) et des prix
  d'abonnement fournisseur ou non — R4 doit mesurer `cached_tokens` par
  poste avant de prioriser R3 en $.
- Les lexiques multilingues (R2/R12) sont le poste d'effort caché ; les
  chats FR/JA/KR/ZH sont supportés par l'extension, un gate EN-only
  dégraderait le service pour eux (le gate doit donc être par langue de
  la fenêtre, avec repli « ambigu → LLM » par défaut).
- Hors périmètre mais adjacent : les blocs injectés dans le prompt principal
  de génération (budget lore 4 000 tok, bloc StoryArc 10–40 lignes,
  summarizer ≤10 000 car.) consomment des tokens du modèle de réponse à
  chaque tour ; leurs plafonds existent déjà et n'ont pas été audités ici.
