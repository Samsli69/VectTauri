# Domaine 5 — Anciens rapports : statut vérifié dans le code actuel

Audit **lecture seule** (aucun code ni ancien rapport modifié ; seule cette note est créée).
HEAD vérifié : `59a0030d` « Merge branch 'port/vectfox-dev-4.1.27' » (VectFox Dev 4.1.20→4.1.27 adapté).
Le projet est tiré de **VectFox (KritBlade)** — chaque item majeur ci-dessous est étiqueté :

- **[Héritage VectFox]** : code/mécanisme venu de `KritBlade/VectFox` (`vectfox/Dev`, branche par défaut du port)
  ou du plugin Similharity amont (`vectfox/Similharity-Plugin-Dev`).
- **[Ajout VectTauri]** : fonctionnalité propre au fork (`src/features/vecttauri/` : Story State, Core Facts,
  inspecteur de recherche ; caches ; correctifs/optimisations de décembre 2026), absente de VectFox amont
  (vérifié : `git ls-tree vectfox/Dev src/features/vecttauri` est vide, aucun `keyword-boost`/`core-facts`/`story-state` amont).
- **[Adaptation TauriTavern]** : réécriture du transport/déploiement pour la WebView TauriTavern
  (shim `builtin-*.js`, pont `/api/vector/*` redb+candle, coffre de clés local, fetch natif).

Statuts : **FAIT** (preuve code actuel) / **PARTIEL** / **NON FAIT** / **OBSOLÈTE** (rapport dépassé par le code ou
écarté volontairement) / **RÉGRESSÉ**. Preuves `fichier:ligne` au HEAD courant, ou commit quand le code a été déplacé.

## Corpus lu intégralement

| Document | Lignes | État au moment de l'écriture |
|---|---|---|
| `RAPPORT-AUDIT.md` | 269 | HEAD `c1b6fb3c` (port VectFox **4.1.9**), mises à jour au fil du texte jusqu'au lot 1 (10 déc.) et au port 4.1.27 (11 déc., l. 27) |
| `RAPPORT-AUDIT-annexe-idees.md` | 1365 | 37 fiches (35 gardées, 2 écartées : n°35, 37) |
| `vecttauri-research/reports/Documentation complète, audit et roadmap RP — VectTauri.md` | 461 | HEAD `026f7b39` (4 déc.), fiches P0–P2, horizons H0–H3 |
| `vecttauri-research/reports/VectTauri features and performance.md` | 126 | 21 leviers classés |
| `vecttauri-research/reports/VectTauri travaux décembre 2026.md` | 179 | bilan d'exécution Phase 0/1 (22 commits) |
| `vecttauri-research/reports/H0 — état final.md` | 52 | H0 déclaré fait, arbre de travail non commité à l'époque |
| `vecttauri-research/audit/01-transport-backends-tauri.md` | 270 | fiches 01–07, HEAD `026f7b39` |
| `vecttauri-research/audit/02-moteur-memoire-rp-et-optimisations.md` | 256 | fiches 1–9, HEAD `026f7b39` |
| `vecttauri-research/audit/03-recherche-rp-et-axes-amelioration.md` | 288 | 8 axes, horizons H0–H3 |
| `vecttauri-research/research_notes/VectTauri features and performance/{ecosystem,long-context,memory-architecture,performance}.md` | 163/191/227/240 | notes de recherche sources des 21 leviers |

`vecttauri-research/audit/` = les 3 fichiers 01–03 ci-dessus (pas de dossier séparé).
`docs/superpowers/` : 6 specs + 6 plans (abandoned-route-memory, current-earlier-labels, event-variety,
presence-hints, swipe-search-reuse, auto-sync-new-chats) — tous implémentés entre le 9 et le 11 déc.
(commits cités §6).

---

## 1. `RAPPORT-AUDIT.md` — points 1 à 22 et écarts du shim (HEAD `c1b6fb3c` → HEAD actuel)

| # | Item | Origine | Statut actuel | Preuve |
|---|---|---|---|---|
| 1 | Vecteurs LoreBase jamais supprimés de Qdrant (filtre `has_id` en trop) | **[Adaptation]** — bug introduit dans le shim ; le plugin Similharity amont filtre déjà par payload `hash` sous tenant (`vectfox/Similharity-Plugin-Dev:qdrant-backend.js:1491-1509`) | **FAIT** (depuis `3f808c03`, 7 déc.) | `builtin-qdrant.js:575-582` (`scopeOf` retire les hashes → pas de clause `has_id`), `:946-948` (tenant → filtre `hash`, sinon points numériques). Réserve : les points déjà orphelins dans Qdrant ne sont pas purgés (rebuild des livres requis, dit le rapport l. 91) ; le chemin non-tenant `:948` reste par identifiants numériques, correct pour les points stockés sous leur hash |
| 2 | Épingles Core Facts ne suivent ni branche ni fenêtre relue | **[Ajout VectTauri]** (Core Facts/pins) × **[Héritage VectFox]** (fork/replacement) — bug de jonction | **FAIT** (test unitaire seulement) | `3f808c03` ; `eventbase-fork.js:219` commentaire + `pinsCarriedToBranch` testé `tests/eventbase-fork-core.test.js:182-186` ; transfert épingles sur remplacement codé. **Reste** : pas de test bout-en-bout recopie branche, cas « rien ne remplace » sans test (le rapport l. 92 le dit toujours) |
| 3 | Insertion Qdrant via le cache de requêtes (éviction + hedge annulé) | **[Adaptation]** | **FAIT** | `builtin-qdrant.js:643-645` : `skipCache: true, signal` avec commentaire explicite |
| 4 | Le shim ne rejette pas pendant un handler bloqué (Stop/timeout sans effet) | **[Adaptation]** — corrigé amont côté plugin par `6e9e1c55` (« a search route stops its own requests when the browser cancels »), réimplémenté dans le shim | **FAIT** | `builtin-similharity.js:1113-1139` (`endedByAbort` + `throwIfAborted` avant/après, handler continué en arrière-plan) |
| 5 | Repli fetch natif Tauri avec la clé Qdrant, redirection non prouvée | **[Adaptation]** ; amont plugin corrigé par `6bf3acce` (redirection même hôte seulement, jamais https→http) | **PARTIEL** (inchangé depuis le rapport l. 28) | `builtin-qdrant.js:146-157` : `maxRedirections: 0` passé à `getTauriHttpFetch()` — qui peut rendre `window.__TAURI__.http.fetch` **ou** `__TAURITAVERN__.http.fetch` (`:138-143`) ; rien ne prouve que le second honore l'option (inconnue ignorée silencieusement) ni que `redirect:'error'` (`:233`) soit mappé. Jamais vérifié dans TauriTavern |
| 6 | Cache embeddings : requête annulée « rejoignable » | **[Ajout VectTauri]** (Phase 1 `eb8e65c6`) | **FAIT** | `embedding-cache.js:19-21,200-201,231` (signal isolé par appelant, vol annulé non rejoint) ; commit `bc6d5e8b` |
| 7 | Cache StoryArc : invalidation ignorée pour clés inconnues | **[Ajout VectTauri]** (cache de session H0) | **FAIT** | `story-arc-events-cache.js:18-20,70-88` (compteur de génération + époque globale `_epoch`, clés cibles même jamais vues) |
| 8 | Cache StoryArc : liste dégradée cachée comme « aucun événement » | **[Ajout VectTauri]** | **FAIT** | `story-arc-retrieval.js:152` (`isWholeListing: events.length > 0 \|\| items.length === 0`) + `c114f69c` |
| 9 | Édition Database Browser n'invalide pas le cache StoryArc | **[Ajout VectTauri]** (Chunk Visualizer) × **[Héritage VectFox]** (event-edits) | **FAIT** | `chunk-visualizer.js:425-461` passe par `writeEditedFields`/`writeEventText` → `eventbase-event-edits.js:102,121,187,199,224` (`invalidateStoryEventsCache`) — plus de grep direct dans `database-browser/` |
| 10 | Cache StoryArc : ni expiration ni vidage au changement de backend/serveur | **[Ajout VectTauri]** | **FAIT** | `story-arc-events-cache.js:11` TTL 5 min, `:28-31` comparaison `source`, `story-arc-retrieval.js:162-165` (`storyEventsSourceOf` backend + hôte:port Qdrant) |
| 11 | Cache Core Facts : lecture ratée servie 5 min comme complète | **[Ajout VectTauri]** | **FAIT** | `eventbase-core-facts.js:104` (`if (!isPartialRead) setCachedCoreFacts(...)`) + `c114f69c` |
| 12 | Cache shim : purge-all remet les compteurs à zéro, liste en cours recache du purgé | **[Adaptation]** | **FAIT** (lot 1, 10 déc.) | `builtin-similharity.js:106,131,144,182` (`_purgeAllGen`) ; commit `7135d739` |
| 13 | Dédoublonnage Core Facts absent en StoryArc/Agent Mode (double injection) | **[Héritage VectFox]** (StoryArc/Agent) × **[Ajout VectTauri]** (Core Facts) ; « antérieur au port » | **FAIT** | `acb1abf3` : `agentic-retrieval.js:148,215`, `eventbase-retrieval.js:901,920` (`dedupeAgainstCoreFacts`) |
| 14 | Summarizer : lecture sans signal quand la pointe n'est pas en mémoire | **[Héritage VectFox]** (fichier) ; l'infrastructure `timed-run` vient du port 4.1.x | **FAIT** | `summarizer-injection.js:440-465,516` (signal propagé, `signal?.aborted` relance) ; `acb1abf3` |
| 15 | Collections retirées : module importait un symbole inexistant, verrous lorebooks jamais migrés | **[Héritage VectFox]** — omission amont corrigée d'abord **désactivée sciemment** côté fork lunarcade, puis rebranchée le 7 déc. (`add04624`) | **FAIT** (politique inversée, voir contradiction C2) | `app/retired-collections.js:26-30` → `collections/index.js:76` ; appelé au démarrage `network-startup.js:42,136`. **Reste** : aucun test du chemin de démarrage `network-startup` (le rapport l. 80 le dit ; `retired-collections.test.js` ne teste que la fonction) |
| 16 | Toast Standard accusant la base au lieu de l'embedding hôte | **[Adaptation TauriTavern]** | **FAIT** | `acb1abf3` : étape « Standard, which embeds the search text first » (`eventbase-search.js`, `embedding-sources.js`) |
| 17 | Story State : boutons manuels (chat brut) vs auto (ordre d'histoire) | **[Ajout VectTauri]** pur | **FAIT** (code, sans test) | `settings-panel.js:1739-1743` : `storyMessages()` pour Update **et** Rebuild, commentaire explicite. Rapport l. 128 : « une ligne de code sans test » — toujours aucun test des boutons (`story-state.test.js` ne couvre que `resolveStoryStateConfig`/update) |
| 18 | Miroir de config LLM lu jamais écrit | **[Ajout VectTauri]** | **FAIT par suppression** (`add04624`) | Aucune occurrence `llm_config_mirror` dans `src/` (grep vide) ; le rapport l. 81 assume « usage desktop » |
| 19 | Textes « Turn off model thinking » | **[Ajout VectTauri]** (menu Reasoning effort) sur textes **[Héritage]** | **FAIT** | Grep « Turn off model thinking » vide dans `src/` ; « Reasoning effort » `model-config-notifier.js:125`, `agentmode-page-markup.js:91`, `llm-provider-call.js:659` |
| 20 | Boost par mots-clés du shim (retiré chez l'amont) | **[Adaptation]** — le shim avait gardé l'ancien `core/keyword-boost.js` que VectFox Dev a supprimé | **FAIT par retrait** (`add04624`) | Aucun `applyKeywordBoosts`/`keywordBoost` dans `builtin-similharity.js` ; cosinus seul renvoyé, boost appliqué une fois dans `vector-api.js`. Effet classement Standard **non mesuré** (rapport l. 82) |
| 21 | Ligne de log « Final events after dedup + trim » disparue | **[Héritage VectFox]** — régression de port | **FAIT** | `eventbase-retrieval.js:927` |
| 22 | `npm test` sans `knip --production` | **[Adaptation]** (package.json du fork) | **FAIT** | `package.json:8` (`knip && knip --production`) ; au passage le hook `onUpdate` du manifeste est réexporté (`index.js:4`, cf. `757c3aca`) |
| — | Shim : signal d'annulation « à l'envers » du plugin (écritures Qdrant autres que l'insert reçoivent le signal ; attentes entre essais l'ignorent) | **[Adaptation]** vs plugin amont | **NON FAIT, latent** | `builtin-qdrant.js:1942-2030` passe `init.signal` à **toutes** les routes (updateMetadata, updateText, delete, purge, keys…) ; le plugin ne le passe qu'en lecture/insertion. Aucun appelant actuel n'expose le cas (rapport l. 161) — inchangé au HEAD |
| — | Shim : URL Qdrant sans clé refusée (403), plugin connecte | **[Adaptation]** — choix voulu et testé du fork (`7ff1d31b`) | **PARTIEL assumé** | Refus gardé ; l'adresse hôte:port sans clé fonctionne. Décision non rouverte depuis le rapport |
| — | Shim : RRF k=60 envoyé sur Qdrant 1.16+ (plugin laisse le défaut k=2) | **[Adaptation]** | **FAIT** (7 déc.) | `builtin-qdrant.js:118-120` (`RRF_QUERY = {fusion:'rrf'}`, `rrfK` non transmis) ; doc corrigée (`Doc/technical/hybrid-backend-comparison.md:292,322`). Le k=60 client Standard subsiste (`hybrid-search.js:60`, `index.js:252` « Qdrant uses its own, 2 ») — **l'A/B k=2 vs 60 reste NON FAIT** (voir rang 15) |
| — | Shim : `PATCH /chunks/:hash/text` sans filtre tenant supprime le point réécrit | **[Adaptation]** | **NON FAIT, latent** | `builtin-qdrant.js:1000-1027` : l'insertion fusionne le tenant du point existant (`:1002`), mais si `!hasTenantScope(body)` le delete vise `{points:[existing.id ?? oldHash]}` (`:1026`) après réinsertion — si l'id est conservé, il vise le nouveau point. Aucun appelant n'atteint ce cas aujourd'hui (chemin EventBase actuel par `event_id`/`writeStoredText`, `eventbase-event-edits.js:117-205`) |
| — | Shim : un index de payload refusé bloque la collection | **[Adaptation]** ; le plugin amont journalise et continue pour **tout** échec d'index (`qdrant-backend.js` plugin, boucle `createPayloadIndexes`) | **FAIT** (lot 1, plus strict que le plugin) | `builtin-qdrant.js:329-342,369,379` : 4xx de refus → log + continue ; réseau/5xx/401/403/404/408/429/499/timeout → remonte (`0ece3b18`). Divergence délibérée documentée : le timeout d'index échoue toujours, contrairement au plugin |
| — | Shim : IDs de clés LoreBase = FNV si `crypto.subtle` absent | **[Adaptation]** | **FAIT** (lot 1) | `src/shared/sha256.js` (SHA-256 JS pur) ; `a44782cc`. Les anciens points FNV sont remplacés à la prochaine écriture / atteints à la suppression |
| — | Shim : second `throwIfAborted` ajouté par l'auditeur | **[Adaptation]** | **FAIT-encadré** | Pas de régression conclue par le vérificateur (rapport l. 168) ; `builtin-similharity.js:1117-1119` |

**Écart amont (§2 du rapport)** : à 4.1.9, « 0 fichier présent seulement chez Dev, 0 correctif manquant ». Au HEAD,
le port 4.1.27 (`59a0030d`, 57 fichiers) n'apporte que : Stop des passes liées (liens StoryArc, clés LoreBase,
Entity-Lore — `b65ed6fc`), file d'appels équitable par connexion déjà portée en 4.1.19 (`901d03e9`), Jev/Gemini
Decision (`6afa8726`), import/fork par l'insert du backend (`cf908b08`, `94599d29`), branche/checkpoint annoncés
comme nouvelle histoire (`3affdc68`, `d2d31598`). **Aucun de ces commits ne corrige un point 1–22** : ils traitent
des sujets postérieurs à l'audit. Le remote `vectfox/Dev` est au même `805771b3` que le port — **rien en attente
amont non porté** au jour de l'audit (les sujets `35c5eca5…` sont les originaux des commits adaptés `b8512572…`).

## 2. Documentation (§4 du rapport) et fiches P0–P2 / H0

| Item | Origine | Statut | Preuve |
|---|---|---|---|
| Page `lorebase-choose-entries.md` obsolète, README « 4.0.0 », vue Standard/Advanced absente, 10 pages manquantes, liens cassés, « quatre valeurs », point 19 | **[Héritage VectFox]** docs portées + **[Adaptation]** README fork | **FAIT** (lot du 7 déc., `1489d01a`) | Page supprimée (absente de `Doc/`) ; `README.md:3` « jusqu'à 4.1.27 », `:216` vue Standard/Advanced, `:969-978` historique incluant H0 et les ports 4.1.19/4.1.27 ; ancres `Point VectTauri at it` réparées (`qdrant-local.md:17,150`) |
| README JP/KR/ZH « deux commits de retard, plugin requis » | **[Héritage VectFox]** | **PARTIEL / OBSOLÈTE partiel** | Les trois fichiers sont des **stubs** de 3 lignes depuis `9b1e44a1` (port 4.0.0) disant « pas de plugin requis, voir le README FR » (`README_JP.md:3` etc.) — l'accusation « plugin requis » du rapport est donc inexacte au HEAD, mais aucune traduction complète n'existe. Le rapport l. 28 les laisse ouverts faute de traducteur : toujours vrai |
| Image inutilisée 1,9 Mo | **[Ajout VectTauri]** (assets du fork) | **NON FAIT** | `assets/20260514_163417_vecttauri.jpg` (1,8 Mo) toujours présente, référencée nulle part hors le rapport ; suppression toujours en attente d'accord |
| P0-1 Last Retrieval : clé UUID vs nom de chat, composantes recency/anchor/formula absentes | **[Ajout VectTauri]** | **FAIT** | `retrieval-inspector.js:57` lit `getChatUUID()` ; `09f43310` (H0) |
| P0-2 : 48 fichiers `core/`,`backends/`,`providers/`,`utils/` encore runtime ; `coreFactsInjection` sans timeout | **[Ajout VectTauri]** (arbre pré-rebase lunarcade conservé par le port 4.0.0) | **FAIT** | Arbres absents du dépôt (`ls core` → inexistant) ; règle `no-legacy-root-tree` dans `.dependency-cruiser.cjs` ; `09f43310` + `1784db30` ; Core Facts borné par le run minuté (`eventbase-reply.js:229`) |
| P0-3 : `STORY_STATE_PROMPT_TAG` non nettoyé ; toast de coupe sans Core Facts/Story State ; défauts divergents ; éditeur/Undo orphelins | **[Ajout VectTauri]** | **FAIT** | `eventbase-reply.js:23,112-115` nettoie les 4 tags ; `memory-cut-warning.js` couvre les tags ajoutés ; défauts alignés `index.js:462-464` = `story-state.js:45-47` (3/2000/1000) ; éditeur+Save+Undo `settings-panel.js:1728-1764`, `chathistory-page-markup.js` |
| P0-4 : Diagnostics Qdrant Cloud `apiKey: null` → 403 | **[Adaptation]** | **FAIT** | `infrastructure-checks.js:320-333` résout `resolveQdrantApiKey()` |
| P1-1 : boîte clé Qdrant (état au reload, corbeille, migration legacy, fallback fetch natif) | **[Adaptation]** | **FAIT*** | `builtin-qdrant.js:1850` (`hasBuiltinKey`), `api-key-boxes.js:137,158`, `index.js:656-665` (migration `qdrant_api_key` → store) ; *le repli natif reste le point 5 PARTIEL ci-dessus, et une clé déjà déplacée dans les secrets ST par une ancienne version doit être recollée (H0, limites restantes) |
| P1-2 : auto-pin, invalidation cache, dédup Core Facts, défaut `eventbase_core_facts_max` | **[Ajout VectTauri]** | **FAIT** | `eventbase-store.js:517` (`pickAutoPinHashes`), invalidations `eventbase-store.js:522,613,715,988`, `vector-api.js:573,600,1088,1155`, `eventbase-event-edits.js:101-223` ; dédup `eventbase-retrieval.js:920` ; défaut déclaré `index.js:345` (=0, UI alignée) |
| P1-3 : Standard `getSavedHashes`/`queryMultipleCollections`/`purgeAll` hors shim, `nativeMeta[i]?.score`, collections mixtes | **[Adaptation]** | **FAIT** sauf collections mixtes | `standard.js:178-193` (via `/chunks/list`), `:640-642` (par collection via plugin si dispo), `:853-858` (`/purge-all` shim) ; `builtin-similharity.js:573` lit `nativeMeta[i]?.score`. **Reste** : collection mixte (vecteurs KV + redb) — toujours traitée par bascule globale, aucune fusion/avertissement trouvé |
| P1-4 : double cache embeddings, `*_url_override` ignoré, single-flight non isolé, `finally` destructeur | **[Ajout VectTauri]** (cache Phase 1) × **[Adaptation]** (couche builtin) | **FAIT** | `vector-api.js:616,635-640` (`resolveProviderApiUrl` + flags override) ; `embedding-cache.js:200-210,307-308` (garde `inFlight.get(k) === flightEntry`, signal par appelant) ; cache unique selon `09f43310` |
| P1-5 : course `corpus-stats.js` (invalidation écrasée par les yields) | **[Héritage VectFox]** (passe IDF) × **[Ajout VectTauri]** (découpage par tranches `4c97c804` sans compteur) | **FAIT** | `corpus-stats.js:41,47-54,119-122,246,294` (`_generations`) |
| P1-6 : régression `measurePageCoverage` (cibles limitées à la page de 50) | **[Ajout VectTauri]** (pagination `9043d433`) | **FAIT** | `database-browser.js:1031-1040` (`story_links.some(link => Boolean(link?.event_id))`) |
| P2-1 : scans 50 000 restants (StoryArc par tour, Core Facts, Summarizer Standard, ghosting 1er tour) | **[Héritage VectFox]** (pattern `LIST_WHOLE_COLLECTION`) | **PARTIEL** | Cache de session StoryArc + requête par IDs Core Facts + filtre `handleList` (`builtin-similharity.js:418,444-446` `matchesChunkFilter`) faits en H0 ; mais `story-arc-retrieval.js:41,147` garde `limit: 50000` (servi par le cache TTL 5 min), `summarizer-injection.js:368,465` garde le fallback liste complète sur Standard (filtre appliqué **après** chargement de toute la collection en mémoire, pas d'index), `collection-export.js:98` idem. Le commentaire amont Dev dit lui-même « indexed so a *future* order_by can page… without pulling every point » — l'amont n'a pas non plus supprimé le scan |
| P2-2 : `search_pieces` jetant le milieu ; `callLlmForJson` strict | **[Ajout VectTauri]** (cap 2+2 de `60595199`) / **[Héritage VectFox]** (parseur JSON) | **FAIT** | `eventbase-retrieval.js:330-362` échantillonnage **uniforme** (plus 2+2), log des pièces jetées ; `agentic-retrieval.js:808-836` extraction du premier objet JSON équilibré |
| P2-3 : Diagnostics (clés inexistantes), chaînes plugin résiduelles, « Simiharit » | **[Adaptation]** | **FAIT** | Greps vides sur `Simiharit`, `Install Similharity`, `qdrant_mode`, `qdrant_cloud_url` dans `src/` ; `diagnostics-dialog.js:187,198` lit `qdrant_use_cloud`/hôte:port |

**H0 — état final** : toutes les fiches cochées « fait » dans ce document sont confirmées au HEAD par le code
ci-dessus (commits `09f43310`, `1784db30`, puis `acb1abf3`, `c114f69c`, `add04624`). Seule fiche « non fait »,
H0.3 (A/B RRF), est toujours non faite (voir rang 15). Les limites restantes listées par H0 (Summarizer Standard
clé par clé au 1er tour — maintenant filtré en mémoire mais pas indexé ; clé Qdrant à recoller ; CORS sans fetch
natif) sont toujours les mêmes au HEAD.

## 3. Les 21 leviers (« VectTauri features and performance.md » + travaux décembre 2026)

| Rang | Item | Origine | Statut | Preuve / écart |
|---|---|---|---|---|
| 1 | Standard sans vecteurs : cosine JS sur vecteurs absents = 0 | **[Adaptation]** | **FAIT** (`de0d3630`) | `builtin-similharity.js` `handleQuery` route natif si pas de vecteurs stockés ; `standard.js:538-547` envoie le texte |
| 2 | Clé Qdrant jamais lue (403) | **[Adaptation]** | **PARTIEL** | Nominal corrigé (`7ff1d31b`, P1-1 ci-dessus) ; angles morts fermés en H0 ; restent point 5 (fetch natif) et URL-sans-clé refusée par choix |
| 3 | `transformers` casse la recherche Standard (501) | **[Adaptation]** | **FAIT pour Standard** | Recherche via `/api/vector/query` hôte ; reste 501 **voulu** sur Qdrant/Test connection (`builtin-embedding.js` `canEmbedInWebView`), documenté `README.md:839` |
| 4 | Éditer un événement perd son identité/liens | **[Héritage VectFox]** (issue amont #19) + **[Adaptation]** (exigence re-embed Qdrant) | **FAIT** | L'amont Dev contient déjà l'édition par `event_id` (`eventPointHash`, `writeEventText` amont l. 97/167 — donc **corrigé amont avant le port 4.1.9**, pas un ajout VectTauri) ; côté fork, `eventbase-event-edits.js:117-205` + writes par le backend (`cf908b08`) |
| 5 | Diagnostics ère-plugin (404, « installez le plugin ») | **[Adaptation]** | **FAIT** | P2-3 ci-dessus ; sondes `/health` + `/backend/init/vectra` du shim (`builtin-similharity.js:1146-1153`) |
| 6 | Balayages O(N) par réponse (Summarizer 50 000, StoryArc, listings trim) | **[Héritage VectFox]** | **PARTIEL** | Voir P2-1 : filtre serveur Qdrant fait (`ff9f35f2`), caches faits ; scans entiers toujours présents (`LIST_WHOLE_COLLECTION`, export, fallback Standard) |
| 7 | Aucun cache d'embedding | **[Ajout VectTauri]** Phase 1 | **FAIT** | `embedding-cache.js` LRU 256 + single-flight (`eb8e65c6`→`f9cb8e00`), clé endpoint (`bca46cd8`) |
| 8 | Bornes de réponse séquentielles (60 s / 160 s) | **[Héritage VectFox]** (reply step) | **FAIT** | `0f7c7aa9` Promise.all + run minuté (`timed-run.js`, porté 4.1.x) ; points 13/14/16 montrent les branches bornées/cancelables |
| 9 | Payload complet à chaque requête Qdrant | **[Héritage VectFox]** (`with_payload: true`) | **PARTIEL** | Mécanisme sélectif présent (`builtin-qdrant.js:122-129` `resolveWithPayload`, `qdrant.js:345,986` `['hash']` pour le lookup cosinus) mais le défaut reste `true` (`:810,886,1061`) et les chemins d'injection ne demandent pas de liste de champs resserrée |
| 10 | Pièces non plafonnées ; 1 appel LLM/événement liens StoryArc | **[Ajout VectTauri]** (cap) / **[Héritage VectFox]** (lots) | **FAIT** | Cap `eventbase_max_search_pieces` (`60595199`+échantillonnage P2-2) ; liens par lots de 5 avec repli unitaire (`story-arc-links.js`, Stop durci en 4.1.27 `b65ed6fc`) |
| 11 | Enregistrement fenêtre O(n²) | **[Héritage VectFox]** (stockage fenêtres) | **FAIT** | `4e50955b` append en place (travaux : 54,8 ms → 0,5 ms / 10 000 fenêtres) |
| 12 | Passe IDF bloquant l'UI | **[Héritage VectFox]** (`corpus-stats.js`) | **FAIT** | Tranches 250/40 ms (`4c97c804`) + course corrigée (P1-5) ; `FETCH_LIMIT=10000` tronque toujours silencieusement au-delà |
| 13 | Database Browser séquentiel à l'ouverture | **[Ajout VectTauri]** (pagination `9043d433`) | **PARTIEL** | Ligne StoryArc links paginée par 50 ; le Chunk Visualizer charge toujours toute la collection (`fetchLimit 0` par défaut, seul l'affichage DOM est paginé — audit 02 §3.6, toujours vrai) |
| 14 | Préfixe LoreBase non byte-stable, plus gros coût LLM | **[Héritage VectFox]** (pick High Accuracy) | **PARTIEL** | Mesuré seulement (`9106eaf9` : `pickCacheShare` `lorebase-reply-core.js:271`, log `lorebase-reply.js:239`) ; le prompt n'a **pas** été réordonné (choix assumé des travaux : ~1 % de gain contre risque de changer les choix) ; le cache du prompt **principal** n'est toujours pas mesuré (voir idée 30) |
| 15 | RRF k=2 (Qdrant) vs k=60 (client) non comparables, A/B requis | **[Adaptation]** | **PARTIEL** | Alignement doc + envoi `{fusion:'rrf'}` faits (§1) ; `hybrid_fusion_method: 'weighted'` existe côté client (`hybrid-search.js:405`) mais **aucun A/B sur requêtes étiquetées n'a eu lieu** (H0.3 « non fait », toujours) faute de harnais (rang 20) |
| 16 | Budget de tokens + plafond du bloc injecté | **[Ajout VectTauri]** proposé | **NON FAIT** | `eventbase-injection-core.js:7,405` : « No hard character budget is enforced » — toujours écrit au HEAD. Seuls plafonds : compteurs Top-K, lignes StoryArc, `summarizer_injection_max_chars` (bloc Summarizer seul) |
| 17 | Fallback verbatim (`key_quotes`, collection messages bruts) | **[Ajout VectTauri]** proposé (schéma amont 1.4 sans citations) | **NON FAIT** | Aucun `key_quotes` dans `src/` (grep) ; schéma toujours **1.4** (`eventbase-schema.js:53`, identique amont Dev) ; `scene_time` verbatim existe (`eventbase-schema.js:279-320`) mais ce n'est pas le texte des messages. La résolution à la volée `source_window_start..end` n'existe pas |
| 18 | Supersession bi-temporelle (`valid_from`/`superseded_by` + passe) | **[Ajout VectTauri]** proposé (levier inspiré Zep/MindMemOS) | **NON FAIT** (substitut partiel) | Aucun champ `valid_*`/`supersedes`/`state_domain` (grep : 2 faux positifs de commentaires) ; substitut lecture seule livré le 9 déc. : étiquettes `changed_since` (§6) — **un label n'est pas une supersession** (pas de statut stocké, pas de pénalité, pas de réconciliation) |
| 19 | Édition/consolidation UX (merge/split/aperçu/undo) | **[Héritage VectFox]** (Chunk Visualizer, Compact) | **PARTIEL** | Édition unitaire par événement + épingles + suppression en masse existent (amont) ; **manquent** merge, split, aperçu avant écriture, undo (les confirmations disent « cannot be undone », `chunk-visualizer.js:506,531`) — aucune opération de curation par lot de type Memory Books/CharMemory |
| 20 | Harnais d'évaluation in-UI (rappel sur son propre chat) | **[Ajout VectTauri]** proposé | **NON FAIT** | Aucun « Recall Lab » / probe set / Recall@K dans `src/` (grep vide) ; restent Query Tester, inspecteur (avec motifs de rejet), comparaison natif-vs-JS — des briques d'observabilité, pas une mesure |
| 21 | Nœuds saga/arc au-dessus du graphe | **[Ajout VectTauri]** proposé | **NON FAIT** | Aucun `record_level`/nœud arc/saga (grep : seuls `context.arc()` canvas) ; `bigger_plot` liste toujours la collection (`story-arc-retrieval.js:41`) |
| — | Migration modèle d'embedding (bge-m3/Qwen3) | **[Ajout VectTauri]** proposé | **NON FAIT volontaire** | Aucun chemin migration/essai dans `src/` ; décision toujours « pas sans mesure » (travaux, H0) — cohérent avec l'absence du rang 20 |

## 4. Audit 03 — les 8 axes (propositions) et horizons H1–H3

| Axe | Origine | Statut au HEAD |
|---|---|---|
| 1. Budget tokens strict + anti Lost-in-the-Middle | **[Ajout VectTauri]** | **NON FAIT** (voir rang 16 ; l'ordre chronologique du bloc et les labels existent, pas d'allocateur inter-blocs) |
| 2. KV-cache 3 zones + epoch lock | **[Ajout VectTauri]** | **PARTIEL** : l'*epoch lock* sur swipe est livré sous forme de réutilisation de recherche (§6, idée 32a) ; les zones 1/2/3, le déplacement Core Facts en tête et l'alignement ghosting/TTL **non faits** ; aucun détecteur de casse (idée 30) |
| 3. Verbatim hybride `key_quotes` | **[Ajout VectTauri]** | **NON FAIT** (rang 17) |
| 4. Supersession bi-temporelle + dreaming | **[Ajout VectTauri]** | **NON FAIT**, substitut étiquettes (§6). L'idée annexe 18 (slot-keyed) n'apporte toujours pas de champs stockés |
| 5. Filtre épistémique `witnesses`/`known_by` | **[Ajout VectTauri]** | **PARTIEL** — première marche livrée : indices de présence (§6, `eventbase-presence-core.js:11` : « never dropped ») ; **aucun champ** `witnesses`/`known_by`/`epistemic_scope` au schéma, aucun mode Strict/Tagged, aucune propagation sur `revelation` |
| 6. Hiérarchie scène→arc→saga + curation UI | **[Ajout VectTauri]** | **NON FAIT** (rang 21 + rang 19) |
| 7. RP Recall Lab | **[Ajout VectTauri]** | **NON FAIT** (rang 20) |
| 8. Backend hybride Rust embarqué sans Qdrant (palier WebView puis natif) | **[Ajout VectTauri]** / hôte TauriTavern | **NON FAIT** : StoryArc/Agent/LoreBase/Entity-Lore exigent toujours `vector_backend === 'qdrant'` (`story-arc-core.js:166`, `agentic-retrieval.js:101`, `lorebase-switch.js:32`, `story-arc-links.js:337`) ; aucun `/api/vector-hybrid`, `qdrant-edge`, sqlite-vec ou ONNX Rust côté extension |
| H1.1/H1.2/H1.3 | | NON FAIT / PARTIEL (swipe) / NON FAIT |
| H2.1–H2.4 | | Tous NON FAIT sauf la première marche présence (H2.2 partiel) |
| H3.1–H3.3 | | Tous NON FAIT (backend Rust, Recall Lab, RMM/dreaming — aucun compteur d'usage, grep vide) |

## 5. Annexe idées — les 37 fiches, statut au HEAD

Origine : toutes **[proposition de recherche]** (agents de l'audit du 7 déc.), à implémenter côté
**[Ajout VectTauri]** sauf mention contraire. « Fait » = livré entre le 9 et le 11 déc.

| # | Idée | Statut | Preuve / reste |
|---|---|---|---|
| 1 | PageRank associatif navigateur (graphe événements-entités) | **NON FAIT** | Grep `PageRank` vide ; StoryArc (héritage, Qdrant, appels LLM) marche les liens typés, le chemin normal n'utilise ni liens ni co-occurrence |
| 2 | Étiquettes actuel/ancien | **FAIT** (9 déc., `1f584c31`) | `eventbase-version-labels`/`changed_since` `eventbase-injection-core.js:86,140,251`, index sujets `eventbase-subject-index.js` ; limites restantes : n° StoryArc ≠ numérotation du bloc, espaces internes non normalisés (`eventbase-subject-keys-core.js:36` trim+lowercase seulement) — limites 3-4 du rapport, toujours ouvertes |
| 3 | Ancrage temporel par règles + routage sans LLM | **PARTIEL** | Seuls `first_time`/`last_time` StoryArc hérités existent (`story-arc-core.js:46-60`, LLM routeur, Qdrant) ; aucun parseur de cues ni filtre de plage sur le chemin normal/Standard |
| 4 | Enrichissement lexical seul (alias/fact-keys → sparse) | **PARTIEL** | Côté requête seulement, héritage StoryArc (`entitySearchText`) ; le texte sparse reste dense+keywords (`stored-chunk.js`), alias non indexés en écriture, dense non allégé |
| 5 | Extraction consciente de la mémoire (top voisins dans le prompt) | **NON FAIT** | L'extracteur ne reçoit aucun événement stocké (grep vide sur `eventbase-extractor.js`) ; compaction a posteriori héritée seule |
| 6 | Trackers d'état paresseux par sujet | **NON FAIT** | Story State global + Entity-Lore hérités inchangés sur ce point ; aucun `sync_point`, aucune chaîne par sujet |
| 7 | Couche chapitre/saga temps contigu | **NON FAIT** | Voir rang 21 |
| 8 | Notes de changement pré-calculées | **NON FAIT** | Aucun événement dérivé ; liens StoryArc typés hérités sans texte |
| 9 | En-tête de contexte de scène dans l'embed | **PARTIEL** | Déjà largement là par héritage : `buildEmbedText` embarque TIME/SCENE_TIME/CHARS/LOCS/ITEMS/KEYS/THREADS (`eventbase-schema.js:310-320`) ; manquent le label d'arc et les noms canoniques post-fusion Entity — l'idée survit surtout comme expérience alias-canoniques |
| 10 | Indices de rappel question-shaped indexés | **NON FAIT** | `keywords`/`open_threads` hérités seuls ; aucun champ `recall_cues`, aucun second vecteur |
| 11 | Diversité MMR sous budget | **PARTIEL→livré version douce** (9 déc., `8809d5d3`) | `event-variety-core.js` pénalise 15 %/répétition **par type** (pas par similarité vecteur, pas de budget tokens) ; limites ouvertes : score NaN (`:44` typeof NaN = number → jamais `>` bestScore, donc relégué sans l'être exprès), tous les `other`/sans type comptent comme un type (`:45,53` clé `''`) |
| 12 | Porte de recherche sans LLM (skip/continue/deep) | **NON FAIT** | `min_chat_length` hérité + forme `current` StoryArc (après appel routeur payant) seuls ; pas de gate par signaux. Le swipe-reuse (idée 32) couvre seulement la régénération, pas le tour ordinaire |
| 13 | HyDE (pseudo-événement hypothétique) | **NON FAIT** | Grep vide ; Agent Mode hérité fait de l'expansion multi-requêtes mots-clés (Qdrant, off par défaut), pas du document-shaped |
| 14 | Passe listwise « rien de pertinent » sur le chemin normal | **NON FAIT** | Le « cut » LLM existe seulement dans StoryArc hérité (Qdrant) ; chemin normal : seuil de score fixe, aucun verdict d'abstention |
| 15 | Requêtes bornées dans le temps (filtre + inversion récence) | **PARTIEL** | Voir idée 3 : formes StoryArc héritées ; pas de filtre de plage ni d'args temporels sur `/vf-search`, pas d'inversion du terme récence |
| 16 | Fusion hybride par score tunée par chat (remplace RRF) | **PARTIEL** | `weighted` client hérité (`hybrid-search.js:405`) ; Qdrant garde RRF natif (`{fusion:'rrf'}`) ; **aucun bouton Tune, aucun alpha mesuré** — dépend du rang 20 |
| 17 | Story State/Entity-Lore en patches delta | **NON FAIT** | `story-state.js:14-15` : « returns the NEW full note » toujours ; aucun id d'item ni opération ADD/EDIT/REMOVE |
| 18 | Supersession par slot (déterministe + LLM conflits implicites) | **NON FAIT** | Voir rang 18 ; seul le readout étiqueté (idée 2) existe |
| 19 | Accessibilité renforcée par l'usage (compteurs) | **NON FAIT** | Aucun `use_count`/`last_used` ; terme récence âge-seul hérité (0,10 × demi-vie) |
| 20 | Registre de fils/promesses typé avec résolution | **NON FAIT** | `open_threads` chaînes héritées + section libre Story State (`story-state-prompts.js:18,50`) ; aucun statut, aucun `resolves`, jamais fermés |
| 21 | Nœuds d'arc bornés par scène, routage seul | **NON FAIT** | Voir rang 21 / axe 6. La variante « jamais injectés à la place des feuilles » du vérificateur n'a pas été retenue faute de construction |
| 22 | File de maintenance au repos (dédoublonnage seul) | **PARTIEL** | Compact hérité = doublons **même fenêtre** ; aucun scheduler idle (`requestIdleCallback` grep vide), aucun pli inter-fenêtres |
| 23 | Audit d'extraction (oubliés + non-supportés) | **NON FAIT** | « Read again » hérité ré-extrait tout ; aucun scoring de risque ni verdict supported/unsupported |
| 24 | Moniteur de dérive de personnage | **NON FAIT** | Grep `drift` vide dans `src/` (hors commentaires) |
| 25 | Ledger de fils + rappels de payoff déclenchés | **NON FAIT** | Doublon de l'idée 20 sous un autre angle (foreshadowing) ; même preuve d'absence |
| 26 | Contrôle de continuité sur la réponse | **NON FAIT** | Rien n'inspecte la réponse générée ; la trace de retrieval nécessaire existe (`retrieval-trace.js`) |
| 27 | Horloge de l'histoire (labels calculés + rappel temporel) | **PARTIEL** | Labels relatifs **déjà hérités** (`story-time.js:34-66`, `eventbase-injection-core.js:27-33`, contre le plus récent daté du bloc) ; manquent l'en-tête « Now », `story_day` ordinal, parsing d'expressions, filtres de plage |
| 28 | Indices de présence + historique de croyances | **PARTIEL→livré (a)** (10 déc., merge `ed47c011`) | (a) `eventbase-presence-core.js`, `not_present` `eventbase-injection-core.js:87,141,256` ; (b) belief history : **non fait**, aucun champ |
| 29 | Fiche d'arc de personnage (traits stables + journal daté) | **PARTIEL** | Entity-Lore hérité a déjà `[Personality]` + `[Key events]` datés ≤15 lignes (`entity-lore-prompts.js:207,218`) — le vérificateur l'avait noté ; manquent les lignes trigger→croyance→comportement, le catch-up append-only, l'injection compacte de scène |
| 30 | Détecteur de casse du cache de prompt | **NON FAIT** | `cached_tokens` lu pour les appels propres (`llm-provider-call.js`, `llm-call-report.js`) et pick LoreBase (`9106eaf9`) ; **aucune mesure du prompt principal**, aucun hash par bloc, aucun taux par fonction |
| 31 | Pré-recherche spéculative | **OBSOLÈTE — écartée volontairement** (9 déc.) | Décision du rapport (gain trop faible à l'usage visé) ; aucun code. À rouvrir seulement pour embedder distant lent |
| 32a | Réutilisation au swipe | **FAIT** (9 déc., `b4258326`) | `eventbase-search-reuse.js` (`src/shared/`), TTL 5 min (`:17,93`), oubli sur toute écriture/épingle/annonce ; limites ouvertes : changement de modèle **dans** un profil ST non vu (≤5 min), aucun trace d'inspecteur sur réemploi, chat au swipe non vérifié dans TauriTavern |
| 32b | Porte d'embedding avant routeur/planner | **NON FAIT** | Aucun journal d'étiquettes ni kNN ; le routeur StoryArc et le planner Agent tournent à chaque tour |
| 33 | Banc de rappel v2 (gold par provenance, attribution, stats appariées) | **NON FAIT** | Voir rang 20 ; l'infrastructure trace existe mais ne consigne pas l'absence au stade candidats (point relevé par le vérificateur, toujours vrai) |
| 34 | Audit de fidélité d'extraction par modèle | **NON FAIT** | Voir rang 20/23 ; `source_message_hashes` hérité rend la chose faisable, rien ne l'implémente |
| 35 | Garde-fou statistique des juges LLM | **NON FAIT — écartée par le vérificateur** | Jugée sans consommateur (aucun outil pairwise dans le produit) ; le reste utile (calibration du juge) reste à fondre dans l'idée 34 si elle naît |
| 36 | Essai de modèle d'embedding sur son propre chat | **NON FAIT** | Aucune collection temporaire ni comparateur ; bloqué par l'idée 33 |
| 37 | Extraction bufferisée par scène | **NON FAIT — écartée par le vérificateur** | Preuve jugée invalide (règle de frontière mal attribuée) ; le levier bon marché (fenêtre fixe plus grande) reste disponible via réglages existants |

**Hors annexe, livrés depuis** : effacement de route abandonnée (`05bce2b5`, spec `abandoned-route-memory`) —
une suppression en fin de chat efface ses événements/épingles/liens avant la réponse suivante, gardes anti-résumé
comprises ; et auto-sync des nouveaux chats (`17e0b707`, défaut **off**) — création de collection au premier
message d'un chat ≤4 messages. Ces deux idées ne figuraient pas dans les 37 ; la première corrige un vrai défaut
de modèle append-only que les anciens rapports n'avaient pas isolé (voir angles morts).

## 6. Specs/plans `docs/superpowers/` — exécution

| Spec/plan | Statut | Commit de merge |
|---|---|---|
| Abandoned route memory | **FAIT** (9 déc.) | `05bce2b5` (fond `c2a182de`, gardes `8d2538ad`, `94292a5f`) |
| Current/earlier labels | **FAIT** (9 déc.) | `1f584c31` ; lot 1 : index sujets durci pendant lecture (`7b91b003`) |
| Event variety | **FAIT** (9 déc.) | `8809d5d3` (`ce0359fb`) ; motif inspecteur dédié `b499f052` |
| Swipe search reuse | **FAIT** (9 déc.) | `b4258326` ; ré-écritures verrouillées `b16b0f48` |
| Presence hints | **FAIT** (10 déc.) | `ed47c011` (`f99e1a41`) |
| Auto-sync new chats | **FAIT** (10 déc., défaut off) | `17e0b707` (`342f998e`) ; branche/checkpoint exclus `d2d31598` (port 4.1.27) |

## 7. Contradictions entre rapports et code / entre rapports

- **C1 — « Rangs 1–5 faits » (travaux §5) vs « partiels » (Documentation complète/audits 01-02)** : les travaux
  déclarent rangs 1–5 et 7–13 « ✓ » sur la foi des commits Phase 0/1 ; les audits du 4 déc. montrent que ces
  correctifs laissaient des angles morts (Diagnostics 403, Core Facts sur `backends/`, Standard hors-shim).
  **Résolution au HEAD** : les audits avaient raison ; H0 (`09f43310`) a fermé les angles morts. Le statut
  « fait » des travaux était prématuré pour les rangs 2, 3, 5 (nominals seuls).
- **C2 — Collections retirées** : « Ne pas réactiver la purge » (`features and performance.md`, « Ce qu'il ne
  faut pas faire » : « c'est la doc qu'il faut corriger ») **contre** RAPPORT point 15 puis décision du 7 déc. :
  rebranchée comme chez VectFox Dev. Le code actuel suit la seconde politique (suppression au démarrage, sans
  demande). Politique destructrice assumée, irréversible, sans test du chemin de démarrage.
- **C3 — RRF k** : le rapport de recherche (rang 15) présente Qdrant k=2 vs client k=60 comme un défaut à
  corriger ; le RAPPORT-AUDIT (mise à jour 7 déc.) constate que l'envoi de k=60 était un ajout exprès du shim
  (`09f43310`) contredisant la doc, et le retire. L'A/B mesurée, elle, n'a jamais eu lieu : l'alignement est
  doc/constante, pas une preuve de qualité.
- **C4 — Story State défauts** : audit 02 cite UI 2000/1000 contre fallback 1800/700 ; H0 aligne tout sur
  2000/1000 (`index.js:463-464` = `story-state.js:46-47`). L'ancien rapport est obsolète sur ce point.
- **C5 — Schéma « 1.5 »** : audits 03/Doc complète proposent un schéma 1.5 (key_quotes, valid_*, witnesses) ;
  le code (fork **et** amont Dev) est toujours en **1.4** (`eventbase-schema.js:53` des deux côtés). Aucune
  migration de schéma n'a été commencée.
- **C6 — « VectTauri n'a que le pick LoreBase mesuré en cache »** (audit 03 §1.2, juste le 4 déc.) vs
  l'extension lit `cached_tokens` pour **tous** ses appels LLM (`llm-provider-call.js:556` d'époque, toujours) :
  le rapport d'audit 03 sous-estime l'existant propre ; en revanche sa conclusion (rien ne mesure le prompt
  principal) reste exacte.
- **C7 — README JP/KR/ZH « plugin requis »** : inexact au HEAD (stubs sans plugin, §2) ; le rapport d'audit
  généralise à partir de l'ancien contenu VectFox. Le vrai reste est l'absence de traduction, pas une erreur.
- **C8 — « 0 correctif amont manquant » (4.1.9) vs points 13/14/20 hérités** : le rapport §2 conclut à la
  parité de contenu, mais les points 13 (antérieur au port), 20 (boost retiré amont, présent dans le shim) et
  21 (ligne de log perdue au port) montrent que la parité fichier-à-fichier masquait des **régressions de port**
  déjà présentes à 4.1.9. La parité 4.1.27 n'a pas été re-mesurée par un audit indépendant dans ce corpus.
- **C9 — État des tests** : 292 fichiers/4527 tests (4 déc.) → 288/4464 (H0, après suppression des 6 tests
  legacy) → 300/4636 (9 déc.) → 305/4699 (lot 1, 10 déc.). Les comptes des rapports sont des instantanés ;
  aucun ne doit être cité comme l'état au HEAD sans re-mesure (411 fichiers de test sur disque au HEAD).

## 8. Héritage VectFox : ce que l'amont avait déjà corrigé, ce que le fork a introduit

**Bug hérités déjà corrigés amont (plugin Similharity / Dev) et correctement portés ou réimplémentés :**
- Suppression par hash sous tenant (plugin `qdrant-backend.js:1499-1509`) → point 1 : le shim l'avait cassé,
  le correctif fork **réaligne sur le plugin**.
- Index de payload tolérant (plugin : log + continue) → lot 1 (version fork plus stricte sur timeout).
- Annulation navigateur des routes search (plugin `6e9e1c55`, `browser-cancel.js`) → point 4 via `endedByAbort`.
- Redirections limitées à l'hôte propre (plugin `6bf3acce`) → point 5 seulement à moitié (fetch TauriTavern non prouvé).
- Collections propres recréées après suppression (plugin `d28e8b47`, Similharity 4.0.3) et échecs Qdrant
  remontés au client (`1118d29f`, 4.0.5) → portés en 4.1.19 (`a0cf89dc`).
- Édition d'événement par identité stable (Dev : `eventPointHash`/`writeEventText`) → rang 4 déjà réglé amont.
- Exécutions minutées/cancelables (Dev 4.1.x, `timed-run`) → points 13/16 du RAPPORT et bornes du reply step.
- Stop sans nouvel appel + file équitable (Dev 4.1.20-27 `d5883ed0`, `56253c21`) → adaptés `b65ed6fc`, `6afa8726` ;
  **aucun correctif amont 4.1.20-27 ne touche les points 1–22** (vérifié par sujets de commits `0114092c..vectfox/Dev`).

**Bugs introduits par les ajouts/adaptations VectTauri (pas dans VectFox amont) :**
adaptation shim (points 1, 3, 12, payload-index bloquant, hash FNV, boost mots-clés fantôme point 20,
RRF k=60 envoyé, signal « à l'envers », PATCH latent) ; ajouts propres (Last Retrieval cassé P0-1, cache
embeddings homonyme point 6 et claims P1-4, caches StoryArc/Core Facts points 7-11, Story State tag figé P0-3
et curseur point 17, miroir LLM mort point 18, pagination C9 `measurePageCoverage`, cap search-pieces 2+2
d'origine) ; phase perf (course IDF sans génération avant P1-5). Le pattern est constant : **le modèle amont
est sain, le déploiement porté (shim) et les modules propres portent presque tous les défauts confirmés**.

**Bugs hérités non corrigés ni amont ni fork** : scans 50 000 (Dev garde `LIST_WHOLE_COLLECTION`), dédoublonnage
Core Facts hors chemin normal (point 13, né de la jonction mais non signalé amont faute de Core Facts),
absence de budget/verbatin/supersession/harnais (manques de modèle, pas des bugs), issue amont #21
(append inter-chats) toujours ouverte côté fork par les collections par chat.

## 9. Idées de l'annexe jamais implémentées qui valent encore le coup (triées)

1. **Extraction consciente de la mémoire (idée 5)** — le levier sans appel supplémentaire le mieux étayé
   encore ouvert ; réduit les doublons qui gaspillent les sièges. Pré-requis doux : ne pas casser les fenêtres
   parallèles (8 à la fois).
2. **Registre de fils/promesses (idées 20/25 fusionnées)** — données déjà extraites (`open_threads`),
   coût nul hors prompt ; c'est le défaut RP le plus visible après la supersession. À construire **avec**
   l'idée 18 (un `promise_or_oath` résolu est un mutateur), pas deux fois.
3. **Supersession stockée (idée 18 / rang 18 / axe 4)** — les étiquettes livrées sont le readout sans le
   write-side ; le gain mesuré (STALE/CUPMem) vient du couple statut+marquage. Reste le chantier schéma 1.5.
4. **Banc de rappel v2 (idée 33 / rang 20)** — toujours le pré-requis de tout le reste (A/B RRF rang 15,
   idée 36 essai d'embedding, idée 16 tuning de fusion) ; sans lui chaque idée ci-dessous reste non mesurable.
5. **Story State en patches delta (idée 17)** — zéro appel en plus, corrige l'érosion par réécritures ;
   ignoré alors que Story State est injecté à chaque tour.
6. **Porte de recherche sans LLM, version conservatrice (idée 12 restreinte)** — ne garder que « deep
   seulement si signal passé », jamais « continue » silencieux ; économie routeur/planner à chaque tour ordinaire.
7. **Aliasing côté écriture (idée 4 version requête)** — réutiliser `entitySearchText` hérité sur le chemin
   normal : coût quasi nul, corrige les surnoms dans les gros castings.
8. **En-tête canonique post-fusion dans l'embed (idée 9 réduite)** — seul le reliquat réel (noms canoniques
   Entity) vaut une expérience Query Tester.
9. **Audit d'extraction (idées 23/34 fusionnées)** — utile avant de choisir un modèle d'extraction bon marché ;
   doit naître avec le garde-fou juge (idée 35 réduite), sinon ses taux sont du bruit.
10. **File de maintenance dédoublonnage-seul (idée 22, manuel d'abord)** — l'idle scheduler est fragile en
    WebView ; un bouton explicite suffit à débloquer les idées 2/18 côté hygiène du store.
11. **Contrôle de continuité (idée 26)** et **dérive de personnage (idée 24)** — valeur RP réelle mais un
    appel par réponse/tour ; seulement après le banc de rappel et en opt-in strict.
12. **Détecteur de casse de cache prompt (idée 30)** — refait par hachage **par bloc** (le vérificateur avait
    corrigé le mécanisme : l'intercepteur ne voit pas les blocs `setExtensionPrompt`).

À ne pas rouvrir sans preuve nouvelle : pré-recherche spéculative (31, écartée), extraction par scène (37,
écartée, preuve invalide), garde-fou juge isolé (35, sans consommateur), HyDE isolé (13, seulement en champ
du planner Agent existant), PageRank (1, preuve NarrativeQA quasi nulle — à mesurer d'abord sur le banc).

## 10. Angles morts : sujets que les anciens audits n'ont jamais couverts

1. **Aucune exécution dans TauriTavern, jamais.** Tous les rapports le déclarent ; les contrats hôte réels
   (`/api/vector/*`, `__TAURITAVERN__.http.fetch`, CSP/`connect-src`, `GENERATE_AFTER_DATA`, la forme du chat
   au swipe) restent **non vérifiés**. `check:host-imports` et `check:profile-request-signal` sont en SKIP faute
   de checkout voisin — l'angle mort est structurel, pas un oubli ponctuel.
2. **Sécurité au-delà de la redaction de clés** : injection de prompt via le contenu des chats/lorebooks dans
   les appels d'extraction/pick (aucun rapport ne traite la surface), XSS dans les visualiseurs (Chunk
   Visualizer, page StoryArc, inspecteur) au regard du contenu d'événement, supply chain des vendors
   (`force-graph-1.52.0.min.js`, jieba WASM, tiny-segmenter — jamais audités, exclus du lint), modèle de
   menace des clés en clair dans le store d'extension et des textes envoyés aux fournisseurs d'embedding
   distants (brouillons inclus si la pré-recherche revenait).
3. **Opérations destructrices et réversibilité** : purge des collections retirées au démarrage, effacement de
   route abandonnée, compactage, import/remplacement de collection — aucun journal d'audit ni undo généralisé
   ; les anciens rapports notent le risque sans auditer les chemins d'erreur partielle (un vidage qui échoue
   en cours ne fut corrigé que pour l'index sujets, lot 1).
4. **Multi-instance / multi-appareils** : caches en mémoire à TTL borné seulement, file d'écriture par
   collection dans un seul onglet, journal de changements Qdrant — la cohérence entre deux fenêtres ou un
   Qdrant partagé n'est traitée que par les TTL. Non couvert.
5. **Accessibilité, tactile, i18n produit** : GUI-DNA est testé visuellement par construction, mais les anciens
   rapports ne couvrent ni lecteurs d'écran/clavier au-delà des tests existants, ni les traductions UI
   (prompts en 6 langues, interface FR/EN, JP/KR/ZH en stub), ni l'usage mobile long (une page courte corrigée
   en 4.1.9 n'est pas un audit mobile).
6. **Coût et quotas des jobs d'arrière-plan** : les limites de débit par connexion et la file équitable sont
   arrivées en 4.1.19 sans que les anciens rapports modélisent le coût cumulé extraction+liens+Entity-Lore+
   Story State par chat long, ni un budget d'appels « au repos ».
7. **Interactions avec l'écosystème d'hôte** : directives OOC / Guided Generations (citées en table par
   l'audit 03, jamais auditées en code), MVU/MVU-preset dans le texte de recherche (après les rapports),
   World Info toujours actif en parallèle de LoreBase (double déclenchement), groupes multi-cartes et
   changement de persona en cours de chat.
8. **Qualité des modèles sur la durée** : dérive de calibration de l'importance, stabilité des scores
   d'extraction entre modèles, CJK (tokenizers couverts fonctionnellement, jamais la qualité de rappel par
   langue), modèles raisonneurs face aux JSON stricts des liens/picks (le `balanced JSON` de P2-2 est un
   pansement, pas une mesure).
9. **Sauvegarde/restauration bout-en-bout** : l'export existe, mais aucun rapport n'a audité un cycle
   export→suppression→import dans l'hôte réel ni la compatibilité des collections partagées ; les correctifs
   d'import 4.1.27 (`94599d29`, `cf908b08`) montrent que le sujet était vivant et non couvert.
10. **Licence et provenance** : AGPL VectFox, CC BY-NC d'un modèle cité en note, vendors — aucun ancien
    rapport ne traite les obligations de redistribution du fork.

## 11. Top restes à faire hérités (synthèse)

1. **Point 5** — prouver dans TauriTavern que le fetch natif (`__TAURI__` **et** `__TAURITAVERN__`) refuse les
   redirections cross-hôte pour la clé Qdrant ; sinon, refuser le repli avec clé. Seul point « incertain » du
   rapport toujours ouvert à gravité potentiellement haute.
2. **Banc de rappel (rang 20 / idée 33)** — débloque A/B RRF (rang 15), tuning de fusion (idée 16), essai
   d'embedding (idée 36) et toute mesure des idées suivantes ; infrastructure trace déjà là.
3. **Budget de tokens du bloc (rang 16)** — les cinq blocs injectés n'ont toujours aucun allocateur commun ;
   le commentaire « no hard budget » est toujours dans le code.
4. **Supersession stockée + registre de fils (rang 18, idées 18/20/25)** — chantier schéma 1.5 commun ;
   les étiquettes et indices de présence livrés en sont les readouts, pas le mécanisme.
5. **Verbatim `key_quotes` + résolution fenêtre source (rang 17 / axe 3)** — jamais commencé.
6. **Extraction consciente de la mémoire (idée 5)** — gain sans appel supplémentaire, toujours absent.
7. **Écarts shim latents** : signal « à l'envers » et `PATCH /text` sans tenant (contrats à aligner sur le
   plugin avant qu'un appelant les expose), URL Qdrant sans clé (décision à rouvrir ou assumer en doc).
8. **Limites connues des livraisons déc. 9-10** : espaces internes des noms (labels), numérotation StoryArc,
   NaN et type `other` (variety), modèle intra-profil et absence de trace (swipe-reuse), détection de présence
   limitée à la collection du chat — toutes listées par le rapport, toujours présentes au HEAD.
9. **Tests manquants** : recopie d'épingles de branche bout-en-bout (point 2), chemin de démarrage des
   collections retirées (point 15), boutons Story State (point 17) — le code est fait, la preuve manque.
10. **Docs restantes** : README JP/KR/ZH en stubs, image orpheline de 1,8 Mo à supprimer ou référencer.
11. **Scans 50 000 résiduels et payload complet par défaut (rangs 6/9, P2-1)** : cache et filtres faits,
    mais les lectures entières et `with_payload: true` par défaut subsistent, côté fork comme côté amont.
12. **Qdrant-only structurel (axe 8)** : rien n'a bougé ; sans backend hybride (WebView ou Rust), quatre
    fonctionnalités phares restent inaccessibles sans Qdrant externe — le différenciateur TauriTavern
    revendiqué par les rapports de recherche reste à construire.

**Régressions** : aucune régression majeure détectée au HEAD sur les items fermés (le merge 4.1.27 ne touche
pas `builtin-qdrant.js` hors index/lote 1 ni les caches corrigés ; le périmètre 4.1.20-27 est
import/fork/liens/Jev/Stop). Deux zones à surveiller plutôt qu'à déclarer régressées : le chemin
`PATCH /text` latent (§1) dont le contrat a changé avec la fusion du tenant dans l'insertion, et le repli
fetch natif (point 5) dont le second fournisseur (`__TAURITAVERN__`) n'a jamais été prouvé.

## 12. Provenance en trois objets : (a) VectFox KritBlade, (b) VectTauri lunarcadedigital, (c) ce dépôt Samsli69

Addendum du coordinateur vérifié localement (remotes du dépôt) : `origin` = `Samsli69/VectTauri` (ce dépôt,
`main` = `59a0030d`, aligné `origin/main`) ; `upstream` = `lunarcadedigital/VectTauri` ; `vectfox` =
`KritBlade/VectFox`. Les trois objets sont **distincts et tous vérifiables localement** via les refs distantes
déjà fetchées (`upstream/main`, `upstream/experimental`, `vectfox/Dev`, `vectfox/Similharity-Plugin-Dev`) —
aucun checkout séparé n'est nécessaire pour trancher ce qui suit, seulement un `git fetch` à jour le jour où
on voudra re-vérifier que (b) n'a pas bougé depuis le 18 nov. 2026.

### (a) VectFox — KritBlade, l'amont originel

Extension SillyTavern (Node + plugin serveur Similharity obligatoire + Qdrant), schéma EventBase, StoryArc,
LoreBase, Entity-Lore, Agent Mode, Database Browser, API publique. Au HEAD du port : `vectfox/Dev` =
`805771b3` (4.1.27, 11 déc. 2026), schéma toujours **1.4**, `LIST_WHOLE_COLLECTION = 50000` toujours présent
(`story-arc-retrieval.js:33` amont). Le plugin Similharity amont (`Similharity-Plugin-Dev` = `1118d29f`, 4.0.5)
est la référence de correction pour le shim (delete-by-hash tenant, index tolérant, annulation, collections
propres recréées, échecs remontés — §8).

### (b) VectTauri « upstream » — lunarcadedigital/VectTauri, déjà existant

Ce que disent les anciens rapports **et** le git local concordent :

- Manifeste : `author: "Lunarcade Digital"`, `version: "1.1.0"`, `homepage: lunarcadedigital/VectTauri`,
  `homePage` restée sur KritBlade/VectFox, `generate_interceptor: vecttauri_rearrangeChat`, hook `onUpdate`.
  L'en-tête de son `index.js` racine : « VECTTAURI — ADVANCED RAG SYSTEM, @author Lunarcade Digital ».
- État : `upstream/main` = `b05d7b9f` (18 nov. 2026) ; `upstream/experimental` = `06515726` (18 nov. 2026,
  plus tard le même jour). Le RAPPORT-AUDIT §2 (« rien à reprendre, 0 commit manquant ») est **toujours exact
  au HEAD** : `git rev-list HEAD..upstream/main` = 0 et `HEAD..upstream/experimental` = 0.
- Architecture : **pas de `src/`**. L'arbre est celui de l'ancien VectFox alpha : `core/*.js` (une soixantaine
  de modules, schéma EventBase **1.3** — `git show upstream/main:core/eventbase-schema.js:49`), `backends/`,
  `providers/`, `utils/`, `ui/*.js` (Database Browser, Search Debug…), entrée racine `index.js`.
  Son `package.json` ne lance que `vitest run` (pas d'eslint/knip/depcruise).
- Apports propres à (b) sur (a) : transport Similharity intégré pour Standard/vectra
  (`utils/builtin-similharity.js`, `utils/builtin-store.js`, « hybrid keyword boost in builtin query »
  `d8fa4bc7`), pont vers le moteur Rust `/api/vector/*` (redb+candle), et — sur `experimental` d'abord —
  **Story State** (`965cad83`, `core/story-state.js`), **Core Facts épinglés** (`dc2aa649`,
  `core/eventbase-pins.js` ; cache `53f4d9b7`), **inspecteur de recherche** (`f2763270`, devenu « Last
  retrieval »), Search Debug, miroir de config LLM mobile (`ce38e817`, `utils/llm-config-store.js`).
  En revanche Qdrant y est encore servi par l'ancien `backends/` + lecture de clé historique : le shim Qdrant
  REST complet n'y existe pas sous la forme `builtin-qdrant.js`.

### (c) Ce dépôt — Samsli69/VectTauri, l'extension publiée actuelle

`Samsli69/VectTauri`, `main` = `59a0030d` (11 déc. 2026), manifeste `version: "2.0.0"`,
`author: "Lunarcade Digital"` (crédit conservé), `homepage: Samsli69/VectTauri`. C'est un fork **des deux** :
il contient (b) en entier (1854 commits d'avance sur `upstream/main`, 1837 sur `experimental`, **0 manquant**)
et porte (a) par ports successifs 4.0.0 → 4.0.1 → 4.1.9 → 4.1.19 → 4.1.27.

### Historique de provenance a → b → c

1. **a → b** (lunarcade, ≤18 nov. 2026) : VectFox alpha adapté à TauriTavern — suppression du plugin Node au
   profit d'un shim WebView (`utils/builtin-*`), vecteurs hôte redb, clés en coffre local, et les trois
   ajouts RP ci-dessus. (b)-main reste sur le schéma 1.3 et l'arbre `core/` ; Story State/Core Facts/
   inspecteur vivent d'abord sur sa branche `experimental` (18 nov., après son dernier merge dans `main`).
2. **b → c, le rebase** (`2a175113`, 28 nov. 2026, auteur sam) : « rebase VectTauri onto VectFox alpha with
   in-app Similharity » — intégration de l'arbre `src/` de (a) (StoryArc, LoreBase, Entity-Lore, API
   publique, GUI-DNA) en **gardant les ajouts de (b)** (transport intégré, Qdrant direct, Story State,
   Core Facts, Last retrieval) déménagés en `src/features/vecttauri/` + `builtin-*.js`, et **en conservant
   l'ancien arbre `core/`+`backends/`+`providers/`+`utils/` de (b) encore importé par les modules déplacés**
   — c'est exactement l'angle mort P0-2 (48 fichiers runtime hors lint/knip/depcruise), créé par ce rebase.
3. **c suit (a)** : ports 4.0.0 (`78354f06`), post-4.0.0 (`d2d1c4a6`), réparations Phase 0/1
   (`de0d3630`…`026f7b39`), **H0** (`09f43310`, `1784db30` : suppression de l'arbre (b) résiduel + règle
   `no-legacy-root-tree`), puis 4.1.9 (`1d21d3a9`→`1d14e3a9`), 4.1.11, 4.1.19 (`9cf85a31`), 4.1.27 (`59a0030d`),
   avec les correctifs propres des 7–11 déc. (points 1–22, lot 1, groupe A, route abandonnée, auto-sync
   nouveaux chats).

### En quoi (c) diverge de (b) au HEAD

`git diff --shortstat upstream/main..HEAD` : **865 fichiers, +158 847 / −79 126 lignes** ; `HEAD` ajoute
1854 commits, n'en manque aucun de (b). Divergences de fond :

- **Structure** : `src/app|features|shared|sillytavern` (a) remplace `core/`+`ui/`+(b) ; les 48 fichiers
  hérités (b) encore actifs au 4 déc. sont supprimés (H0) — (c) n'importe plus rien de l'arbre racine (b).
- **Version de modèle** : schéma EventBase **1.4** (port 4.0.0 de a) contre 1.3 chez (b) ; `manifest` 2.0.0
  contre 1.1.0 ; défauts relevés entre-temps (top-K, etc.).
- **Transport** : le shim (b) (`utils/builtin-similharity.js`, surtout vectra/Standard) devient un shim
  complet dans (c) (`builtin-qdrant.js` REST Qdrant direct + `builtin-decisions/store/embedding/write-order`),
  créé au rebase `2a175113` (« direct local Qdrant ») et aligné ensuite sur le plugin de (a) — ses défauts
  (points 1, 3, 4, 5, 12, index, hash, PATCH latent) sont donc **propres à (c)**, pas hérités de (b) ni de (a).
- **Collections et données** : (c) conserve la compatibilité des collections (b) (schéma monté 1.3→1.4 par
  les migrations portées de a) ; les collections « retirées » de (b)/(a) sont purgées au démarrage depuis le
  7 déc. (`add04624`) — politique (a), contre l'usage (b) qui les préservait.
- **(b) est figé** : dernier commit le 18 nov. 2026 ; (c) ne « suit » plus (b) du tout (surveillance inutile,
  RAPPORT §2). Tout écart futur de (b) serait un commit que (c) n'a pas — à re-vérifier après un `git fetch`.

### Findings hérités : a vs b vs propres à c

| Finding | Hérité de (a) VectFox | Hérité de (b) lunarcade | Propre à (c) Samsli69 |
|---|---|---|---|
| Point 1 (delete LoreBase), 3 (cache insertion), 4 (shim bloqué), 5 (fetch natif), 12 (purge), index payload, hash FNV, PATCH latent, signal inversé, RRF k=60 envoyé | Non — le plugin (a) est correct sur ces routes | Non — (b) n'a pas ce shim Qdrant | **Oui** : shim complet créé au rebase ; correctifs = réalignement sur le plugin (a) |
| Point 2 (épingles branche/re-read) | Fork/replacement (a) | Core Facts/pins (b, `dc2aa649`) | Jonction non branchée au rebase — défaut **b×a révélé par c** |
| Points 6, 7, 10 (caches embeddings/StoryArc) | — | Cache Core Facts (b, `53f4d9b7`) pour le point 11 | **Oui** : cache embeddings Phase 1 (`eb8e65c6`) et cache StoryArc H0 créés dans (c) |
| Point 11 (cache Core Facts dégradé) | — | **Oui**, cache de (b) conservé tel quel | Conservé, puis borné (`c114f69c`) |
| Point 13 (double injection) | StoryArc/Agent (a) | Core Facts (b) | Jonction ; « antérieur au port » = déjà présent dans l'arbre (b)-rebasé |
| Point 14 (Summarizer sans signal) | **Oui** (fichier a) | — | Infrastructure `timed-run` (a 4.1.x) branchée en c |
| Point 15 (collections retirées) | Comportement (a) | (b) désactivait la purge pour préserver les données | Module cassé au rebase, politique re-tranchée en faveur de (a) le 7 déc. |
| Point 17 (curseur Story State), P0-3 (tag figé, éditeur orphelin) | — | **Oui** : Story State né chez (b) (`965cad83`, `core/story-state.js` + boutons `ui-manager.js` passant le chat brut) | Conservé au rebase ; corrigé en c (`acb1abf3`, H0) |
| Point 18 (miroir LLM mort) | — | **Oui** : miroir mobile de (b) (`ce38e817`), devenu sans lecteur sur desktop | Supprimé en c (`add04624`) |
| Point 20 (boost mots-clés du shim) | (a) l'avait retiré | **Oui** : « hybrid keyword boost in builtin query » (b, `d8fa4bc7`) | Conservé par le shim de c jusqu'au retrait du 7 déc. |
| P0-1 (Last Retrieval clé UUID) | — | Inspecteur né chez (b) (`f2763270`) avec clé **cohérente** (`recordRetrievalTrace(currentChatId)`, `core/eventbase-workflow.js:1310` chez (b)) | **Oui** : la divergence de clé est introduite par le rebase/port en c (écriture `chatMetadata.integrity`) |
| P0-2 (arbre racine 48 fichiers) | — | Arbre `core/` de (b) | **Oui** : créé par le rebase c qui l'a gardé importé depuis `src/` ; supprimé en H0 |
| P0-4/P1-1 (clé Qdrant), P1-3 (Standard hors shim) | — | Coffre local et pont redb nés chez (b) | **Oui** pour les angles morts : (b) n'avait pas le shim Qdrant complet ni Diagnostics alignés ; `7ff1d31b` et H0 sont des créations de c |
| P1-2 (auto-pin mort, dédup, défaut max) | — | Mécanismes Core Facts de (b) perdus au rebase | Régression de rebase en c, restaurée en H0 |
| P1-4 (double cache, override, single-flight) | — | — | **Oui** (Phase 1 de c, `eb8e65c6`/`bca46cd8`) |
| P1-5 (course IDF) | Passe IDF (`corpus-stats`) de (a) | — | Tranches sans génération ajoutées en c (`4c97c804`) |
| P1-6 (`measurePageCoverage`) | — | — | **Oui** : pagination créée en c (`9043d433`) |
| P2-1 (scans 50 000), rang 6 | **Oui** (a garde encore le scan) | (b) idem via `core/` | Filtres/cache ajoutés en c, scans résiduels communs a+b+c |
| Rangs 1–3 (Standard sans vecteurs, clé, transformers), rang 5 (diagnostics plugin) | Déploiement plugin de (a) | Pont `/api/vector/*` et shim Standard de (b) | Défauts de jonction shim/rebase en c ; nominaux corrigés Phase 0, angles morts en H0 |
| Rang 4 (édition perd l'identité) | Issue (a) #19, corrigée amont par `eventPointHash` | — | Déjà réglé dans le port 4.0.0 de c |

**Ce qu'il faudrait pour trancher le reste** : (b) **est** vérifiable localement (refs `upstream/*` fetchées,
arbres et historiques ci-dessus interrogés par `git show/ls-tree/grep`). Resteraient à prouver seulement :
l'état réel côté GitHub si le remote local n'a pas été fetché depuis le 18 nov. 2026 (un `git fetch upstream`
suffit), et le comportement runtime de (b) (jamais exécuté non plus) — l'historique porté suffit pour la
provenance, pas pour l'exécution.
