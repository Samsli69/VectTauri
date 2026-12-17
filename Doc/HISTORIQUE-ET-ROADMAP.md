# VectTauri — Historique consolidé, bugs restants et suggestions

Ce document est **l'endroit unique** pour l'histoire du projet, les bugs et limites
encore ouverts, et les suggestions d'amélioration. Il remplace et consolide les
anciens fichiers dispersés : rapports d'audit (`docs/audit-rp-*.md`,
`docs/benchmark-rp-phase3.md`, `RAPPORT-AUDIT.md` et son annexe), les plans et
specs `docs/superpowers/`, tout le corpus `vecttauri-research/` (audits,
rapports et notes de recherche), le registre de benchmarks
`Doc/technical/benchmarking.md`, et les fichiers texte orphelins de `Doc/`.
L'index complet des sources consolidées est en §5 ; l'historique git reste la
preuve, ce document est la synthèse.

**Règle d'usage (à partir de maintenant) :** tout nouvel audit, plan, mesure ou
bilan s'écrit ici, dans la section concernée — pas de nouveau fichier d'audit
séparé. Les documents produit vivants restent en place (§6) : le README et la
documentation d'utilisation sous `Doc/features`, `Doc/getting-started`,
`Doc/developers` et les notes techniques courantes.

---

## 1. Historique — ce qui a été fait

### 1.1 Timeline par ères (1 984 commits, 2025-10-29 → 2026-12-15)

| Période | Commits | Essentiel |
|---|---:|---|
| 2025-10-29→31 | 22 | Lancement expérimental de l'extension, blitz de bugfixes le jour même. |
| 2025-11-21→30 | 85 | Réécriture « Rabbit RAG v2 / VectHare 2.0 » : UI native, recherche hybride, auto-tagging, ingestion granulaire, passages de `vecthare` à `similharity`, providers BananaBread/Milvus/Kobold, diagnostics. |
| 2025-12-01→23 | 179 | Recherche/Qdrant natif hybride, BM25+porter, pondération temporelle, filtres d'activation lorebook, tableau de santé des backends. Puis **129 jours sans commit** (janv.–avr. 2026 vides). |
| 2026-05-01→31 | 575 | Résurrection : support CJK, Agent Mode, renommage VectFox + système de migration de collections, vague d'audit du 26/05 + restauration de la suite de tests, support coréen, sparse natif + RRF. |
| 2026-06→09 | 146 | Stabilisation, versions 3.5 → 3.6.9 : ghosting, ordre chronologique, correctifs d'issues #11–#15. |
| 2026-10 | 54 | **Pivot VectTauri** : stripping MVU, fork d'EventBase depuis le parent, puis transport Similharity intégré au WebView pour TauriTavern (URL de bridge configurable, puis mode intégré permanent sans UI de mode). |
| 2026-11 | 661 | Méga-vague : 258 commits « bump VectFox » (3.6.19 → 3.6.276) entrelacés avec StoryArc (mode + page), pick LoreBase par intercepteur, Story State. |
| 2026-12-01→15 | 262 | Portages VectFox 4.0.0 → 4.1.27, deux vagues d'audit (voir 1.3), puis les phases RP/perf/UX du 13-14/12 (voir 1.5), et les correctifs DeepSeek/Custom et index Qdrant du 15/12. |

Les travaux de la **Phase 0 du 17/12/2026** sont dans le worktree, non commités : ils ne figurent pas dans ce décompte et aucun commit ne leur est attribué ici ; voir §1.8.

### 1.2 Portages VectFox et adaptations VectTauri (résumé du journal README)

Le journal complet par commit reste dans `README.md` §25 ; en substance :

- **Portage initial** jusqu'à VectFox 4.0.0 (`c4e3cf74`) : descriptions LoreBase, High Accuracy, export/import d'un lorebook entier, Allow again/Disallow again, schéma événement 1.4 (`concepts`, `sub_tags`), onglet Entity réduit aux personnes, ghosting, empreintes de mots, nettoyage de 8 réglages morts, parité du shim intégré avec Similharity 4.0.0.
- **Post-4.0.0 → 4.1.27** par vagues (4.0.2, 4.1.9, 4.1.10/11, 4.1.12→19, 4.1.20→27) : toasts de bloc coupé, clés masquées dans les erreurs, modes manuels OpenRouter/Ollama/Jev puis profils de connexion, Gemini Decision pour Jev, file d'appels équitable par connexion, exécutions minutées, vue Standard/Advanced, annulation dans le transport intégré, Stop qui n'envoie plus aucun appel en attente (liens StoryArc, clés LoreBase, Entity-Lore).
- **Adaptations VectTauri propres** (conservées à chaque portage) : transport intégré au WebView (aucun plugin serveur), Qdrant en direct, appels d'embedding et de Jev depuis le WebView, Story State, Core Facts, Last retrieval ; liens StoryArc toujours par lots de 5 ; un seul toast de modèle invalide par lot ; vecteurs copiés transmis à TauriTavern par le transport intégré ; **Auto-sync new chats** sans effet dans une branche.
- **Identité conservée pour compatibilité** : objet public `VectFox`, événements `vectfox_*`, slash commands `/vf-*`, préfixe UI `VectFox_` ; seuls les réglages vivent sous `extension_settings.vecttauri`. Les trois objets historiques à ne pas confondre (provenance a→b→c) : **a** KritBlade/VectFox (amont), **b** lunarcadedigital/VectTauri (fork intermédiaire), **c** Samsli69/VectTauri (ce dépôt).

### 1.3 Vagues d'audit de décembre 2026

- **4 déc. — trois audits + recherche.** Transport/backends Tauri (7 fiches : les dossiers racine `core/ backends/ providers/ utils/` n'étaient pas morts — 43/45 fichiers runtime hors lint/knip ; angle mort clé Qdrant Cloud ; Standard cassé hors shim) ; moteur mémoire RP (9 fiches : Last Retrieval cassé par clé UUID, Core Facts à moitié débranché au portage 4.0.0, tag Story State laissé en cache quand désactivé, `coreFactsInjection` sans timeout, plafond search-pieces qui amputait le milieu) ; critique de la recherche OpenCode + 8 axes. Fusion documentée dans la « Documentation complète, audit et roadmap RP ».
- **6 déc. — exécution H0.** Toutes les fiches P0-1→P2-3 faites (suppression des 48 fichiers racine + règle `no-legacy-root-tree`, éditeur Story State, migration clé Qdrant), 4 464 tests verts. Seule fiche non faite : H0.3 (A/B RRF k=2 vs 60, faute de jeu étiqueté — toujours en attente, voir §3.3 n°3).
- **7 déc. — `RAPPORT-AUDIT.md` + annexe idées (37 fiches, 35 gardées).** Verdict portage : rien à reprendre d'upstream (0 code manquant sur 105 fichiers `src` divergents) ; « 0 grave dans le port lui-même, mais 1 bug sérieux dans le shim Qdrant, 3 moyens, 1 incertain et une quinzaine de mineurs ». Le même jour : #1–4, #6–11 (caches), #13/14/16, #15 (politique inversée : purge des collections retirées réactivée), #18 (miroir LLM supprimé), #20 (boost shim retiré), #21/#22 (ligne de log, knip restauré dont le vrai défaut `onUpdate` non exporté), décisions RRF (`{fusion:'rrf'}` toujours, k=2 natif) et refus Qdrant sans clé conservé. Tests : 4 499 → 4 699 (10 déc.).
- **9–11 déc. — features du rapport.** Portage 4.1.19 + Similharity 4.0.5 ; étiquettes de version/courant **faites** ; variété d'événements **faite** ; réutilisation de recherche au swipe **faite** ; présence (indices de personnages) **faite** le 10 déc. ; mémoire de route abandonnée effacée à la suppression en fin de chat ; pré-recherche spéculative **écartée** (gain trop faible). Lot 1 (10 déc.) : course de compteurs de purge, index payload rejeté, hash LoreBase en SHA-256 pur JS (`src/shared/sha256.js`), correctifs d'étiquettes et d'inspector. Portage 4.1.27 le 11 déc.
- **12 déc. — second audit complet (`59a0030d`, 80 findings) + Phase 0 / Lot A / Lot B.** Phase 0 (83/83 cases) : échelle rerank natif, vraie TF BM25, poids coercés, reset URL Qdrant, import restaurable, vendor jieba sans CDN, drain des clés legacy vers les secrets, timeouts de lectures (60 s), CI stricte avec SillyTavern épinglé et planchers de couverture. Lot A (50/50) : finitions et durcissements. Lot B (46/46) : signaux d'arrêt StoryArc/LoreBase/extraction, breaker LLM, rate-limit 60/min + Retry-After, verrou tokenizer, fork/change-numbers, validation d'import, garde ReDoS runtime du text-cleaning, cap d'extraction après validation, init isolée par étapes, Public API avec questions d'écriture. **Décision rerank ensuite corrigée** : à poids égaux le classement natif Qdrant ne suit pas le JS (Spearman médiane 0,719 mesurée ; 0,900 à l'échelle 3 contre 0,909 à 1 sur même pool) → re-rank natif **off par défaut**, JS =baseline, ne pas réappliquer l'échelle 3.0 sans protocole pré-enregistré (médiane > 0,95, min > 0,90).
- **13–14 déc. — audits RP.** Audit du 13/12 (5 findings : étiquettes de récap trompeuses, fausse correction par scène ultérieure, connaissance sans preuve → audiences enregistrées `informed_characters`, récap qui sous-remplit, budgets non bornés séparément) + phase 2 (4 bugs reproduits : révélation abandonnée qui retire l'avertissement de confidentialité, résolution retirée qui reste effective, avertissement d'état obsolète, budget qui évince un souvenir court) + vérification phases 9–15 sur TauriTavern réel (640 msgs/160 candidats/29 retenus identiques WebKit et Chromium ; long 5 000 msgs : 6/7 faits de référence, 7/7 avec les rappels) + audit rollback du 14/12 (5+1 findings corrigés : souvenir post-rollback, Story State écarté par extraction tardive, audiences incomplètes, doublon avec récap, jour UTC≠local). Benchmark budget partagé : ~15 % du contexte, à 5 000 msgs 8 904 vs 10 554 octets avec budget (−15,6 % EventBase seul), 35/35 faits de référence avec état+ﬁls+budget adaptatif contre 30/35 en référence.

### 1.4 Programme de recherche (décembre 2026)

Deux corpus de notes, re-vérifiés au 12/12 dans le rapport final :
- **Notes du 4 déc.** (écosystème, long-context, architectures mémoire, performance) : dégradation long-contexte robuste dès 32K indépendamment de la récupération ; prompt caching = préfixe exact octets ; hiérarchie des échecs mesurée (extraction > retrieval miss > faits périmés > duplication) ; cache exact content-addressed comme premier levier perf ; quantization int8 ~sans perte ; « ce qu'il ne faut pas faire » (cache sémantique, cross-encoder par défaut, décroissance-suppression, HNSW en JS, WebGPU par défaut, multi-user/auth dans l'extension, timeouts comme optimisation, horodatages volatils dans le bloc mémoire).
- **Notes du 12 déc.** (bugs retrieval/appels LLMs/backends/sécurité, coûts, algorithmes reconstitués, concurrents, papiers) : 25 sites d'appels LLM/embeddings inventoriés ; coût dominé par le template d'extraction ré-envoyé à chaque fenêtre de 2 messages (~175 k tok d'entrée / 100 msgs avant contenu) ; verdict final : « structurellement sain et remarquablement testé, mais algorithmiquement non calibré ».
- **Contraintes RP long-cours** (à garder en tête pour toute proposition) : asymétrie épistémique (qui sait quoi), voix verbatim à préserver, coexistence de plusieurs couches d'injection dans le prompt, confiance ≠ présence, et **aucun chiffre de benchmark QA factuel ne se transfère tel quel au RP** — d'où le banc de rappel (§3.1 n°1) comme pré-requis.

### 1.5 Phases du 14/12/2026 (audit perf/UX/RP → implémentation)

- **Phase 1 — fiabilité** (`6daaec23`) : le store intégré refuse d'écrire dans les réglages tant que le store TauriTavern n'est pas prêt (plus de données scindées, clés jamais en clair dans settings.json) ; toasts VectTauri toujours en texte brut via un wrapper dédié ; import de fichier lu en continu avec progression annulable, parsé dans un worker ; test navigateur de sauvegarde enrichi (export tronqué/interrompu → dernière bonne copie conservée) et branché en CI.
- **Phase 2 — performances** (`be92c41e..1041cf4b`) : IDF corpus servi depuis le cache pendant recalcul en arrière-plan (seuil 256 écritures / 10 min) au lieu d'être reconstruit à chaque tour en Standard ; lectures/inserts/purges du magasin intégré par lots concurrents limités (slices de 32, `allSettled` par slice) ; cache de collections borné par LRU (réglage **Cached collections**, défaut 4) ; protocole de mesures TauriTavern (§4) ; CI épinglée ubuntu-24.04 (Playwright 1.60 n'a pas de Chromium pour ubuntu-26.04).
- **Phases 3-5** (`44daf9bc..bdc21bd7` + doc `4781906b`) : timeouts de 15 s sur les fetches des sélecteurs de modèles, rendu des options dédupliqué, segmenters CJK fusionnés ; phrase de cadrage fixe avant les souvenirs injectés (§1.5) ; suppression des réglages morts (huit puis dix) avec migrations de nettoyage ; validation complète (suite complète, coverage, replays Chromium **et** WebKitGTK).

### 1.6 État actuel en bref

Extension SillyTavern/TauriTavern sans serveur : EventBase extrait des événements structurés (schéma 1.6) par fenêtres LLM, les vectorise (Standard/Vectra via l'hôte, ou Qdrant local/Cloud via le transport intégré au WebView), et injecte à chaque réponse les événements retrouvés (vectoriel + BM25, re-rank importance/persistance/récence) enveloppés par la phrase de cadrage, la balise XML et le Context prompt. Autour : Summarizer Injection, Ghosting, Agent Mode (Qdrant), StoryArc, LoreBase (choix d'entrées par modèle, Jev en mode rapide), Entity-Lore, Story State, Core Facts, Last retrieval, AutoSync, Database Browser, sauvegardes locales, plafonds de dépenses, API publique `VectFox` pour les autres extensions.
### 1.7 Mesures connues (datées, à re-citer avec leur date)

- **LoreBase (banc auteur, 14 scènes, livre de 320 entrées)** : High Accuracy précision 0,737 / rappel 0,547 / F2 0,557 ; Fast and Cheap [Jev] 0,689/0,520/0,514 ; DeepLore@6447 0,722/0,531/0,540 ; mots-clés TauriTavern 0,139/0,943/0,421 à 26 230 tokens. Coûts auteur (GPT-6 Luna, snapshot 2026-11-28) : Fast and Cheap ≈ $0,0005/réponse ≈ 1,8 s, High Accuracy ≈ $0,0011 ≈ 4,3–5,1 s. Sur un 2e livre (chat chinois 2 624 msgs), la ligne « characters » gagne contre « asking for every kind » (T57/T58) ; DeepLore atteint le niveau High Accuracy une fois 2 entrées sans trigger-word rendues atteignables ; WorldsApart non mesurable sur ce livre (38 010 tokens > budget 20 000, recherche bge-m3 en échec).
- **StoryArc** (mesures auteur, chat 1 822 événements) : Regenerate links ≈ $0,70 sur GPT-6 Luna en 16–24 min ; routeur ≈ $0,0001, lien ≈ $0,0004, cut ≈ $0,0023, thread-pick ≈ $0,0024 par appel ; attente question passée 13–20 s.
- **Entity-Lore** (GPT-6 Luna, histoire la plus longue) : catch-up ≈ 0,6 M tokens contre ≈ 9 M pour une réécriture complète (≈15× moins) ; 1re entrée (8 événements) ≈ 2 200 in/1 300 out ; rewrite (103 événements) ≈ 16 300/3 000.
- **Pipeline de lecture** : écriture en pipeline ≈ 35 % plus rapide que le mode série ; chat de 2 382 messages ≈ 25 min au lieu de 40 ; lecture LLM médiane 10–12 s/fenêtre. Le hedge d'insertion avait produit des 500 de 2,1 Mo et un index Vectra cassé (12 POST parallèles) — d'où la file d'écritures par collection (issue #25).
- **Budget partagé** (benchmark du 14/12, voir 1.3) : à 5 000 msgs, budget partagé+adaptatif 8 904 octets contre 10 554 sans, sans perdre de faits de référence.
- **Tests (17/12/2026, Phase 0)** : `npm test` vert sous Node 24.12.0 et Node 26.15.1 (~22–23 s) — 351 fichiers passés + 1 ignoré (352), 5 554 tests passés + 6 ignorés (5 560). Couverture (`npm run test:coverage`, Node 24.12.0) : lignes 84,82 %, branches 79,60 %, fonctions 89,82 % hors vendor ; 48 modules critiques gatés par `tools/check-coverage-floors.mjs` (42 + `eventbase-deleted-messages-core.js` + 5 `recall-lab/*`), 10 modules UI/mountless rapportés sans plancher. Suite passée de 4 464 tests (H0, 6 déc.) à ces 5 560.

### 1.8 Phase 0 — 17/12/2026 (contrat de vérité documentaire et durcissement)

- **Suppression de messages** : correctif livré dans le worktree (non commité) — snapshot immuable par collection + file sérialisée dès `MESSAGE_DELETED`, attente d'un run auto-sync déjà en lecture, protection des événements neufs d'un chat ré-étendu (`liveStoryHashes`), progression (tip/fenêtres) non réécrite si une autre lecture l'a avancée, purge avant la recherche de chaque réponse bornée par le Retrieval timeout (poursuite en arrière-plan), cache de refus effacé aux resets/imports ; épingles et liens StoryArc retirés. Une suppression au milieu du chat ou un résumé qui remplace des messages reste refusée (raison en log Verbose seulement), et les événements restent éditables dans le Database Browser ; la visibilité UI du refus est renvoyée en Phase 1.
- **Recall Lab** : livré — `src/features/recall-lab/` (core, runner, adapter EventBase, markup, UI), entrée **Action → Checks → Recall Lab**, doc `Doc/features/recall-lab.md`, fixture `tests/fixtures/recall-lab-rp.json` (42 questions, 34 événements, K=10) et 5 fichiers `tests/recall-lab-*.test.js`. Dry-run EventBase seul (`retrieveEvents` + `formatRetrievedMemories`), Agent Mode et StoryArc forcés off, aucune écriture ni extraction LLM, embeddings de requête possiblement facturés ; Recall@K, recallAll, MRR, nDCG@K, contamination, fausse supersession, octets, questions en échec, comparaison A/B (B − A). **Pas encore de mesure réelle sur Qdrant/LLM** : tests avec raccords simulés/oracle, UI jsdom ; limites v0 dans la doc (bloc EventBase seul, pas de finalisation du budget partagé, K dans le dataset, pas de persistance).
- **Verrou de base** : Node ≥ 24 (`.nvmrc` = 24, `engines.node >= 24`) ; la suite passe aussi sous Node 26.15.1 grâce au harnais `localStorage` ; `npm ci` ; `npm run check:coverage-floors` (`tools/check-coverage-floors.mjs`) : 48 modules critiques gatés (42 + `eventbase-deleted-messages-core.js` + 5 `recall-lab/*`), 10 modules UI/mountless rapportés, OK au 17/12. Workflow CI mis à jour (audit prod `npm audit --omit=dev --audit-level=high`, couverture + planchers, job `webkit-replay` expérimental non bloquant, e2e commenté/planifié) mais **pas encore exécuté sur GitHub** (worktree non commité) : à valider au prochain push.
- **Contrat de vérité documentaire** : README, `Doc/features/{eventbase,recall-lab,action-page-tools}.md`, `Doc/getting-started/{faq,first-setup,install}.md`, `Doc/technical/auto-sync.md`, cette roadmap et `GEMINI.md` corrigés (schéma 1.6, anciennes collections supprimées au démarrage, options retirées, défauts, seuils de couverture, licence AGPL-3.0, périmètre de Purge/Production tests, suppression de messages, Recall Lab, relevés finaux) ; garde `tests/docs-truth.test.js` (24 tests, verts sous Node 24.12.0).
- **Tests Phase 0** : `npx vitest run tests/docs-truth.test.js` — 24 tests verts sous Node 24.12.0 (17/12) ; run complet `npm test` — 351 fichiers passés + 1 ignoré (352), 5 554 tests passés + 6 ignorés (5 560), Node 24.12.0 et Node 26.15.1, ~22–23 s. Aucun commit Phase 0 n'est créé à ce stade (worktree non commité).

---

## 2. Bugs restants et limites connues

Statut au 17/12/2026, dédupliqué entre les sources. « Ouvert » = explicitement non résolu dans la source la plus récente qui en parle ; plusieurs items du 12/12 ont depuis été fermés par les audits RP du 13-14/12, les Phases 1-5 ou la Phase 0 du 17/12 (noté quand c'est le cas).

### 2.1 Recherche et classement

- **Pas de plafond dur combiné du prompt.** Aucun budget global caractères/tokens à l'injection : ni EventBase (top-K ≤ 32), ni Core Facts (≤ 30), ni StoryArc ne sont plafonnés ensemble ; le budget partagé ne réduit que les résultats EventBase ordinaires et les blocs protégés peuvent dépasser la cible. Seul le Summarizer a un `max_chars` (que son premier bloc peut dépasser). Dépassement silencieux côté hôte possible.
- **Rerank natif Qdrant non équivalent au JS.** Sa « similarité » est un score de fusion RRF (k=2), pas un cosinus : à poids égaux les ordres diffèrent (Spearman médiane 0,719). Décision du 12-13/12 : natif **opt-in**, JS en baseline ; ne pas réappliquer l'échelle 3.0 sans protocole pré-enregistré. Le filtre natif exclut aussi les points sans `importance`/`source_window_end` là où le JS les conserve.
- **Corpus-IDF tronqué à 10 000 chunks** (`FETCH_LIMIT`, `hasMore` jamais lu) : au-delà, les stats sont partielles en silence. Le recalcul est maintenant servi-stale-while-rebuild (Phase 2), mais la troncature demeure.
- **Divergence tokenisation requête ≠ index** en mode jieba/tiny : la requête A1/A2 ne ressemble pas à l'index (segmenter, apostrophes, chiffres, CJK 1 caractère) → BM25 dégradé silencieusement, surtout FR/CJK.
- **A1/A2 plafonnés aux ~100 candidats vectoriels** : un mot rare hors du top-100 ANN est invisible (seul A3/Qdrant voit toute la collection). Limite assumée des chemins Standard.
- **Scores incomparables entre voies** dans les déduplications (échelles A1/A2/A3 différentes comparées directement) ; seuil de similarité lu sur la recherche dense seule (un événement entré par la jambe sparse avec `threshold>0` peut être éliminé) ; récence clampée ≥ 0 (événements « futurs »/cross-chat à recency = 1,0 ; sans date ≈ bonus nul).
- **Estimations partout** : tokens estimés par ratio octets (~3 octets/token), pas de tokeniseur réel ; latence et coût combinés « remain unmeasured » faute de télémétrie des appels (§2.2).

### 2.2 Appels LLM, annulation et coûts (recherche du 12/12, partiellement résorbé depuis)

- **Template d'extraction ré-envoyé en entier à chaque micro-fenêtre** (~3 500 tok pour 2 messages) : le coût dominant mesuré par modèle, pas par mesure — aucun `cache_control` explicite. Les usages renvoyés par les fournisseurs sont désormais journalisés par **Model usage** pour les appels de génération (tokens d'entrée/sortie, cache, raisonnement, coût) ; les embeddings restent hors ledger.
- **Annulation dépendante du host** : le signal porté par SillyTavern (marqueur non énumérable) peut être perdu si l'hôte wrappe le signal → timeout/annulation VectFox perdus alors que l'UI abandonne. Aucun fallback runtime. Plusieurs chemins (extraction manuelle, liens StoryArc, clés LoreBase, Entity-Lore, StoryState) n'ont qu'une annulation d'attente en file, pas du réseau.
- **Amplification de retries** : workflow × API vectorielle × hedge pouvait atteindre ~48 POST par lot en panne fournisseur (hedges perdants avortés côté navigateur, pas côté serveur). Le breaker + le rate-limit par défaut (60/min, Lot B) bornent le pire cas ; le budget total de tentatives reste une suggestion (§3.2, R11).
- **Travail spéculatif payant** : recette StoryArc lancée avant la réponse du routeur (jetée si échec), planner payé avant vérification qu'il y a des collections à interroger, double embedding du dernier message dans certains chemins.
- **Observabilité des coûts partielle** : les appels de génération (EventBase, StoryArc, StoryState, Agent Mode, LoreBase/Jev) sont reportés par feature avec usage et coût dans **Diagnostics → Backend health → Model usage** ; les embeddings restent hors ledger, Jev ne fournit pas de tokens de complétion, et les échecs StoryState restent en `warn` console seulement. (Le ledger interne d'appels existe pour les appels génération depuis Lot B ; les embeddings restent hors comptabilité.)
- **Entity-Lore/LoreBase** : tranche unique jusqu'à 30 000 tok pour Entity-Lore, réécriture = tout l'historique du personnage renvoyé ; TOC High Accuracy non bornée ; previews/API/query-tester hors mémoïsation (repaient planner/router/embeddings à chaque invocation identique).

### 2.3 Backends, transport et données

- **Changement de modèle d'embedding à dimension égale** : les vecteurs périmés ne sont plus injectés depuis le 12/12 (ignorés à la recherche), mais la collection reste illisible jusqu'à revectorisation — silence possible côté utilisateur si tous les vecteurs viennent de l'ancien modèle.
- **Sentinel tokenizer en multitenancy** : un seul point sentinel pour tout `vecttauri_main` ; une purge filtrée l'exclut, puis une revectorisation avec un autre tokenizer peut échouer durablement ; le premier tenant fige le mode pour tous.
- **Toggle multitenancy sans migration** : basculer le mode rend les collections existantes invisibles (0 résultat) jusqu'à revectorisation, sans avertissement préparé.
- **Collision des change-numbers entre processus** : pas d'incrément atomique côté Qdrant client ; collision inter-onglets = limite documentée au code, pas de promesse.
- **Latents du shim sans appelant actuel** : signal d'annulation « à l'envers » du plugin sur les écritures autres que l'insert ; `PATCH /chunks/:hash/text` sans filtre tenant (supprime le point qu'il vient de réécrire) ; transport par objet `Request` qui perd corps et signal ; delete/update Qdrant sans scope tenant par point-id hash.
- **Fetch natif Tauri et redirections** : rien ne prouve depuis ce dépôt que `window.__TAURITAVERN__.http.fetch` respecte le refus de redirection pour la clé Qdrant (seul point « incertain » du 7/12, toujours ouvert — mitigation `maxRedirections: 0` côté Node). URL Qdrant sans clé refusée (403) alors que le plugin connecte : décision assumée, testée.
- **Collections mixtes Standard** (KV + redb) : toujours bascule globale, aucune fusion ni avertissement.
- **Scans 50 000 résiduels** : `LIST_WHOLE_COLLECTION`, export et certains fallbacks lisent encore toute la collection ; payload complet par défaut sur Qdrant (`with_payload: true`) malgré le mode sélectif disponible.
- **Import** : l'overwrite est maintenant restaurable (snapshot + rollback, Lot A/Phase 0) ; restent la limite de dimension 16 384 ajoutée en Phase 1 et le parsing worker (fallback thread principal si le worker ne démarre pas — le parse bloque alors l'UI).
- **Qdrant sur dossier Windows monté** : lectures relues en zéros après redémarrage, collection « damaged » non réparable par VectTauri (dommage dans les fichiers Qdrant eux-mêmes).
- **Hash sparse FNV-1a 32-bit** : collisions (~25 % dès 50k tokens uniques selon l'estimation du 12/12) → dégradation BM25 silencieuse.
- **Standard + Qdrant Cloud sans fetch natif** : si le cluster refuse l'origine du WebView et que l'hôte n'expose pas de fetch HTTP natif, l'appel échoue. Sur Standard, le Summarizer lit encore la collection clé par clé au premier tour d'une session.
- **Modes manuels OpenRouter/vLLM en voie de retrait** (annoncé, échéance « 3 months after the VectTauri release that brought connection profiles ») : ni retirés ni stabilisés à ce jour.

### 2.4 Sémantique RP (limites assumées, pas des bugs de code)

- **Le narrateur lit les mémoires privées** : les audiences enregistrées et les indices de présence guident le modèle, sans garantir le secret — un essai en dialogue réel reste nécessaire pour juger.
- **Liaison de fils fragile** : la résolution exige le même libellé et une fenêtre enregistrée ultérieure ; un extracteur qui paraphrase sur des extraits séparés casse le lien ; les résolutions hors plage examinée (revue limitée aux 100 événements récents) sont manquées.
- **Clés de sujet heuristiques** : deux engagements indépendants même casting partagent une clé ; ajouter un témoin change la clé ; l'étiquette prudente « may have changed since » tient lieu de supersession explicite.
- **Connaissance par nom = heuristique** : un personnage nommé n'est pas forcément présent ni informé ; un témoin silencieux peut manquer dans `characters` ; les personnages des autres chats/archives ne sont pas détectés.
- **Anciens événements sans empreintes** : ils perdent les indications (audiences, étiquettes de version, tiers vérifiés) — dégradation silencieuse des vieilles collections.
- **Ambiguïtés post-rollback assumées** : un texte identique à un autre message reste ambigu ; une ancienne date uniquement en UTC ne retrouve pas son fuseau initial. Les enregistrements restent en base (exclus au rappel seulement) pour éviter toute suppression irréversible après résumé.
- **Story State peut garder un fait de route abandonnée** jusqu'à sa prochaine mise à jour ; la suppression en milieu de chat n'efface rien (par conception).
- **Réutilisation swipe** : un changement de modèle dans le profil de connexion n'est pas vu pendant ≤ 5 min (TTL) ; aucun événement ne marque la recherche réutilisée dans l'inspector ; changement de branche non vérifié côté TauriTavern.
- **Dernier tour jamais lu** par auto-sync tant que le chat n'est pas continué (settle-lag, par conception) ; un vieux chat court (≤ 4 msgs) compte comme nouveau chat ; les branches au greeting démarrent sans les événements du parent ; une collection créée vide reste listée jusqu'à suppression manuelle.
- **Suppression de messages** : seuls les événements des messages supprimés en fin de chat sont purgés automatiquement (dès `MESSAGE_DELETED`, snapshot immuable par collection + file sérialisée, attente d'un run auto-sync déjà en lecture, protection des événements neufs d'un chat ré-étendu, progression non réécrite si une autre lecture l'a avancée, puis vérification avant la recherche de la réponse suivante bornée par le Retrieval timeout). Une suppression au milieu du chat ou un résumé qui remplace des messages entraîne un refus (`story-moved`, `moved-at-the-cut`, `nothing-kept`) : rien n'est supprimé, et le refus n'apparaît qu'en journal Verbose ; sa visibilité dans l'interface est renvoyée en Phase 1. Les événements restent visibles et éditables dans le Database Browser.
- **StoryArc hors répartition de budget** : la chaîne StoryArc reste entière et hors du tri des blocs — le budget mémoire ne la couvre pas.

---
### 2.5 Sécurité (résidus assumés, modèle de menace inchangé)

Le modèle de menace reste : une seule personne, son WebView, ses clés ; toute
extension ou tout script de la page a le même pouvoir que VectTauri. Les
questions d'écriture de l'API publique sont un garde-fou d'ergonomie, pas une
frontière de sécurité (l'`owner` est auto-déclaré). Résidus connus :

- **Clés en clair dans le store WebView** (copies locales du shim) et **fallback `/api/secrets/find`** pour rapatrier des clés : design assumé du transport intégré, pas de chiffrement possible côté WebView.
- **Monkey-patch global de `fetch`** par le transport intégré.
- **XSS via toasts** : suspect au 12/12 (« non vérifiable sans hôte ») — **fermé en Phase 1** par le wrapper texte brut (`src/shared/toast.js`) ; l'échappement des listes de modèles (S9) fermé en Phase 3 (`escapeHtmlAttribute`).
- **URLs utilisateur sans allowlist** protocole/hôte sur les chemins qui envoient une clé (dépend de la config de l'utilisateur).
- **Import PNG** : borne de sortie de décompression en place (128 Mio) depuis le Lot A.
- **ReDoS** : garde runtime du text-cleaning en place (Lot B) ; l'heuristique reste un motif, pas une preuve.
- **Logs** : les contenus de chat passent en logs `warn` conditionnels seulement (niveaux/domaine explicites, jamais par défaut) ; `redactKeyMaterial` sur les réponses d'erreur.
- **Injection de prompt** via chats/lorebooks/collections partagées : jamais auditée comme surface propre (le cadrage fixe de la Phase 4 est une mitigation partielle, pas une garantie).
- **Supply chain des vendors** (`force-graph`, jieba WASM, tiny-segmenter) jamais auditée hors l'ancien S1 (CDN jieba — fermé : les deux variantes sont fournies avec l'extension, aucun téléchargement).
- **Multi-utilisateur** : Qdrant n'a pas de contrôle d'accès par utilisateur en install par défaut ; la voie actuelle reste un Qdrant + un TauriTavern par personne.

### 2.6 Tests, validation et harness

- **Aucune validation réelle TauriTavern ni appel payant n'a jamais tourné** dans les audits (le seul essai réel : la vérification phases 9-15 sur install Canary locale). Contrats hôte (`/api/vector/*`, CSP/`connect-src`, swipe) non vérifiés de bout en bout.
- **Gates hôte sautés en silence** sans checkout SillyTavern (exit 0 local) : un vert local ne prouve pas les gates. En CI ils tournent stricts contre le checkout épinglé.
- **E2E Playwright non automatisé en CI** (navigateur + login manuel) ; URL personnelle en dur dans la config e2e. Le replay RP navigateur (Chromium) tourne en CI depuis la Phase 1 ; un job `webkit-replay` expérimental (Xvfb headless, `continue-on-error`) a été ajouté au workflow Phase 0 mais n'a pas encore tourné sur GitHub ; l'e2e reste commenté/planifié.
- **Workflow CI Phase 0 pas encore exécuté sur GitHub** (worktree non commité) : audit prod, couverture + planchers et replay Chromium sont configurés, à valider au prochain push. Les relevés de tests/couverture du 17/12 viennent de runs locaux (Node 24.12.0 et 26.15.1).
- **Recall Lab sans run réel** : la Phase 0 ne teste que le core, le runner, l'adapter, la fixture (oracle/regressé simulé) et le dialogue en jsdom ; aucun run réel Qdrant/LLM/embeddings n'a été mesuré. Voir les limites v0 dans `Doc/features/recall-lab.md`.
- **Flake sans cause** : `search-requests-carry-signal.test.js` a observé deux appels hybrid-query pour au moins trois attendus — cause intermittente non déterminée (audit rollback).
- **Tests manquants nommés** (code fait, preuve absente) : recopie d'épingles de branche de bout en bout ; chemin de démarrage des collections retirées ; boutons Story State (« une ligne de code sans test ») ; cas limites des triggers corpus (âge) couverts en Phase 2 ; handlers de panneau sans seam DOM (vérifiés statiquement) ; garde jieba-non-chargé qui ne distingue pas le fallback Intl des bigrammes.
- **Trois tests lents (~7 s, timeouts)** identifiés le 12/12 ; mesures de perf du magasin intégré non encore prises sur hôte réel (§4).

### 2.7 Dette de code et de documentation

- **Fichiers géants** : `settings-panel.js` (~2 200 lignes, `bindSettingsEvents` ~1 800 lignes), `database-browser.js`, `builtin-qdrant.js`, `builtin-similharity.js` — la CI jscpd plafonne les clones (baseline 123 lignes) plutôt que de réécrire.
- **Minors différés des revues Phases 2-5** (tous triés non bloquants) : pas de test unitaire direct du contrat `parallelInSlices` (couverture indirecte à 200 items par site ; le test d'échec du fix wave couvre settle/rejet) ; `carriedVectorHashes` calculé avant dédup (arête mixte, métadonnée seulement) ; réglage cache `null`/`''` → clamp 1 au lieu du défaut 4 (sens mémoire-sûr) ; test d'écriture du réglage qui ré-appelle `bindNumberSetting` au lieu de piloter le panneau ; sélectionneurs vérifiés seulement statiquement (pas de `.show()`/tri/sélection épinglés) ; ligne de log dupliquée dans le picker embedding ; bytes de framing non comptés sur le chemin budget soft non-finalize ; LRU touché seulement sur les chargements de collection complète.
- **Dette documentaire résiduelle** : `README_JP/KR/ZH` sont des traductions de l'ancien README VectFox (disent encore que le plugin serveur est requis, étiquettent le README français « English ») — jamais mis à jour faute de pouvoir garantir la traduction ; image orpheline `assets/20260514_…vecttauri.jpg` (1,9 Mio, non référencée, suppression en attente d'accord) ; tensions de nommage `extension_settings.vectfox` dans les notes techniques contre `vecttauri` dans le README ; `Doc/technical/dev_helper.md` le plus hétérogène/périssable des notes techniques ; README français et `Doc/getting-started`/`Doc/features` anglais (pas de politique de langue unifiée). Les défauts périmés de `eventbase.md` et le stub `GEMINI.md` ont été corrigés le 17/12 (Phase 0, §1.8) ; `Doc/features/recall-lab.md` documente Recall Lab, `action-page-tools.md` ne dit plus « 4 tools », et la Pick limit de `lorebase.md` est correcte (12 en High Accuracy, 6 par défaut en Fast and Cheap), contrairement à ce qu'affirmait cette roadmap ; `tests/docs-truth.test.js` garde ces points.

---

## 3. Suggestions d'amélioration (non implémentées, dédupliquées)

Classées par le consensus des sources. Les listes énumérées d'origine (annexe idées du 7/12, R1–R13 coûts du 12/12, alternatives algorithmiques, backlog F-A→F-AC) sont préservées en fin de section pour ne rien perdre.

### 3.1 Prioritaires (répétées dans ≥3 sources)

1. **Banc de rappel étiqueté (« Recall Lab »)** — 100–200 questions or par chat, Recall@K/MRR, comparateur A/B in-UI. Pré-requis de tout le reste : sans lui, rerank, fusions, budgets et constantes sont non falsifiables. Livré en Phase 0 (17/12, §1.8 : Action → Recall Lab, doc `Doc/features/recall-lab.md`, fixture 42 questions/34 événements, 5 fichiers de tests) ; les métriques réelles sur Qdrant/LLM restent à produire (aucun run réel en Phase 0).
2. **Budget/plafond strict de tokens entre tous les blocs** — enveloppes par bloc (Core Facts, Story State, LoreBase, EventBase, Summarizer), dégradation gracieuse, journalisation de ce qui a été écarté. Le budget partagé actuel ne plafonne pas l'ensemble (§2.1).
3. **Ledger interne complet des appels** (usage par feature/tour, `cached_tokens` par poste, imputation StoryState corrigée) — les appels de génération sont comptés par feature et affichés dans Model usage (usage, cache, raisonnement, coût) ; les embeddings restent hors comptabilité, Jev sans tokens de complétion.
4. **Verbatim hybride** (`key_quotes` ≤ 2×120 car., résolution à la volée des messages sources, jamais de double vectorisation) — non fait. Le schéma actuel est **1.6** (1.5 = `informed_characters`/`resolved_threads`, 1.6 = `state_basis`) : ce champ devra prendre un schéma ultérieur (1.7+ / 2.0), pas « 1.5 ».
5. **Supersession bi-temporelle** (`valid_from/to`, `supersedes`, jamais de suppression) + réconciliation — non faite. Le schéma 1.6 ajoute `state_basis` et le rappel compare les états (`changed since`), mais sans bornes temporelles ni lien de supersession.
6. **Extraction consciente de la mémoire** (les événements stockés les plus proches dans le prompt d'extraction, zéro appel supplémentaire) — levier sans coût additionnel le mieux étayé encore ouvert.
7. **Registre typé de fils ouverts/promesses** avec résolution explicite — les `open_threads` et `resolved_threads` sont extraits et leur statut est calculé au rappel (`thread_status`, `eventbase-threads-core.js`), avec un suivi dans RP timeline ; il n'y a pas de registre typé persistant ni d'UI dédiée.
8. **Filtrage épistémique** (`witnesses`/`known_by` à l'extraction, modes Strict/Tagged) — les audiences (`informed_characters`), `state_basis`, les indices de présence et l'isolation de branche sont livrés ; il manque les modes Strict/Tagged et les champs de témoins/croyance par personnage.
9. **Hiérarchie scène→arc→saga + curation humaine** (Merge/Split/Pin/Mark Superseded/View Source/Undo dans le visualiseur) — Merge/Split/Hide d'entités, le graphe StoryArc et Pin (Core Facts) existent ; pas de hiérarchie scène/arc/saga, de Mark Superseded, de View Source ni d'Undo. Les nœuds routent, ne remplacent jamais les événements (consolidation agressive = perte de rappel mesurée).
10. **Préservation du cache KV du prompt principal** (zones, gel par époque/swipe) — le swipe-reuse livré est une première marche ; zones et détecteur par bloc non faits.

### 3.2 Réductions de coûts déterministes (R1–R13, 12/12 — état au 17/12)

R1 **partiel** (reuse de la recherche EventBase au swipe, pas le pick LoreBase) · R2 gate déterministe avant routeur/planner · R3 **livré** sous forme de découpage par budget de tokens (`eventbase_input_tokens`, `eventbase_context_tokens`, Estimate full read) · R4 ledger par feature et plafonds/menus de dépenses globaux, pas de budgets durs par feature · R5 StoryState gaté par types + feed cappé · R6 gate « aucun lien plausible » StoryArc · R7 pré-filtrage LoreBase ≤100 entrées + early-exit · R8 early-exit planner · R9 mémoïsation par hash au-delà du cache d'embedding · R10 **partiel** (profil d'extraction secondaire pour extraits courts, pas un smallest-model par complexité mesurée) · R11 budget total de tentatives d'embedding partagé · R12 gate zéro-événement heuristique (shadow ≥99 % exigé seulement) · R13 `max_tokens` proportionnels à la tâche. Garde-fous communs : métriques par feature, taux de `[]`, accord gate↔LLM ; « mode zéro-LLM » dégradé comme plancher de résilience (BM25-only, pre-search seul, clés natives ST…).

### 3.3 Alternatives algorithmiques (12, N10 — pré-requis commun : banc étiqueté 30–50 requêtes/chat)

1. Unifier la tokenisation requête sur le chemin d'index (supprime le mismatch CJK/FR). 2. Corriger l'échelle du rerank natif ou lookup cosinus parallèle (bug §2.1). 3. A/B des fusions (RRF k ∈ {2,10,60} × A1/A2/A3, prefetch fixe) — jamais fait (H0.3). 4. IDF standard + corpus incrémental à l'insert (le stale-while-rebuild de la Phase 2 en est le substitut borné ; la troncature 10 000 reste). 5. BM25F léger par champ. 6. Ablation leave-one-out des poids de rerank. 7. MMR sémantique en complément de la variété par type. 8. Alias canoniques indexés au sparse seul. 9. Pliage diacritique double-token. 10. Cap de pièces adaptatif au temps restant. 11. Dédup sémantique à l'écriture bornée (lien de supersession, jamais suppression). 12. Encodeur sparse appris / BM25F serveur Qdrant 1.20 — seulement après latence WebView mesurée + banc.

### 3.4 Backlog features F-A → F-AC (rapport final du 12/12, §11)

F-A Recall Lab in-UI (livré en Phase 0, §1.8 ; métriques réelles à produire) · F-B traces JSONL rejouables · F-C budget inter-blocs · F-D schéma suivant (1.7+ / 2.0) bi-temporel — le schéma 1.5/1.6 est déjà utilisé par les audiences et `state_basis` · F-E registre fils/promesses · F-F verbatim `key_quotes` · F-G extraction consciente · F-H StoryState en patches delta · F-I trackers par sujet fusionnés dans Story State · F-J hiérarchie arc/saga + publication WI éditable · F-K canon synthétisé · F-L perspectives/secrets épistémiques · F-M mémoire inter-chats par personnage · F-N export markdown par personnage · F-O Prompt Breakdown complet dans Last retrieval · F-P détecteur de casse du cache par hachage par bloc · F-Q gel du seuil d'injection · F-R résumé sous les messages sources + édition au message · F-S boutons manuels par message (API publique) · F-T sièges probabilistes secondaires seulement · F-U ratios récent/similaires/aléatoire · F-V collection « documents » Data Bank · F-W capture heuristique zéro-appel · F-X file de maintenance dédup-seule (manuelle d'abord) · F-Y audit d'extraction + juge calibré · F-Z essai d'embedding sur son propre chat · F-AA contrôle continuité/dérive opt-in strict · F-AB backend hybride sans Qdrant externe · F-AC intégration MVU via l'API (ne pas implémenter le tracker).

### 3.5 Idées de l'annexe du 7/12 encore ouvertes (32, regroupées)

**Sans appel LLM (quick wins)** : rappel associatif par graphe d'entités (preuve faible sur du récit — mesurer d'abord) ; ancrage temporel et routage par type de question sans planner ; porte de recherche sans modèle (skip/normal/deep) ; récence renforcée par l'usage (demi-vie ∝ importance plutôt que l'âge seul).
**Hors chemin de réponse (appels modèle différés)** : registre de fils/promesses typé ; Story State/Entity-Lore en patches delta ; extraction consciente de la mémoire ; cues de rappel questionnés à l'extraction ; moniteur de dérive de personnage ; contrôle de continuité de la réponse avec preuves (rappel du détecteur ≈55 % mesuré ailleurs) ; supersession par slot ; banc de rappel v2 ; audit d'extraction (récupérer les manqués, flagger les non-supportés) ; détecteur de casse du cache du prompt principal.
**Constructions lourdes** : trackers d'état par sujet ; nœuds chapitre/saga routant sans se substituer ; notes d'évolution pré-calculées ; file de maintenance dédup-seule ; fiche d'arc de personnage (traits stables + journal daté) ; horloge narrative (temps écoulé calculé, rappel borné par le temps) ; historique de croyances ; gate appris pour la réutilisation de recherche.
**Qualité de recherche** : enrichment lexical sparse (alias/faits) ; en-tête de contexte de scène sur chaque événement embarqué ; requête hypothétique (HyDE, bras RRF seulement) ; passe « cut and order » avec verdict explicite rien-pertinent ; requêtes bornées par le temps ; fusion hybride par score avec un poids tuné par chat (remplacer le RRF pur par rang).
**Fait depuis** : étiquettes de version (9/12), variété/anti-répétition (9/12), indices de présence (10/12, première moitié de l'idée 28), réutilisation swipe (9/12, première moitié de l'idée 32). **Écartées** : pré-recherche spéculative (gain trop faible), garde par juge isolé, extraction tamponnée par scène (preuve invalide).

### 3.6 À ne pas faire (interdictions explicites convergentes)

Tracker d'état interne (le README positionne déjà l'outil ailleurs) ; hiérarchie récursive remplaçant les événements ; graphe serveur complet ou GraphRAG/PPR client sans banc ; résumé glissant unique ; cache sémantique ; cross-encoder par défaut ; décroissance-comme-suppression ; HNSW en JS ; WebGPU par défaut ; multi-user/auth dans l'extension ; timeouts comme optimisation ; horodatages volatils dans le bloc mémoire ; probabiliste sur le top-k principal ; Smart Context natif ; code tiers sans audit de licence (AGPL ≠ idée libre) ; politiques « uncapped » ; pré-recherche spéculative. Les chiffres de la littérature (LoCoMo/LongMemEval/Ragas…) sont des sources à re-citer avec garde-fous, jamais des faits produit.

---
## 4. Protocole de mesures TauriTavern (en attente — aucun run fait)

Le magasin intégré lisait/écrivait/supprimait les enregistrements un par un ; il batch maintenant par slices de 32 opérations en vol, borne le cache de collections (4 par défaut), et sert les stats corpus en stale-while-rebuild. Les tests pinent la forme (fake store lent : parallélisme + plafond de slice) mais pas le temps réel sur un hôte TauriTavern. **Rien n'a été mesuré : chaque cellule ci-dessous est « pending ».**

**À lancer** sur une machine avec TauriTavern, collections Standard (backend intégré) d'environ 1k, 10k et 50k chunks. Préparer chaque taille une fois, l'exporter, et réimporter **le même fichier exporté** pour tous les runs. Noter à chaque run : machine, builds TauriTavern et VectTauri, date, **type de store hôte** (`extension.store` global ou fallback per-chat — un avant/après ne compte que si les deux bras résolvent le même), réglages (`builtin_collection_cache_max`, `STORE_SLICE_SIZE`), compte exact de chunks.

Pour chaque taille, les deux bras (avant batching / après), ≥3 runs par bras, médiane, tous les runs conservés, dans cet ordre :
1. **Import** du fichier exporté, du clic à la collection complète.
2. **Première liste à froid** : redémarrer TauriTavern (cache mémoire vide), ouvrir le Database Browser, jusqu'à la première liste de chunks affichée.
3. **Une réponse** : auto-sync et corpus IDF sur, même chat, même message, mêmes réglages prompt/modèle dans les deux bras ; du send au premier token (retrieval + injection + démarrage de génération — l'attente réelle de l'utilisateur), ≥3 réponses par bras.
4. **Purge-all** en dernier (destructif).

Le knob `STORE_SLICE_SIZE` (32, `src/features/vector-backend/builtin-store.js`) est un pari jusqu'à mesure : en cas de stalls hôte (UI gelée, erreurs store sous charge), baisser à 16 puis 8, re-mesurer les lignes touchées, et noter la valeur utilisée par ligne.

| Taille | Chunks exacts | Build | Store hôte | `STORE_SLICE_SIZE` | 1re liste (à froid) | Import | Purge-all | Une réponse |
|---|---|---|---|---|---|---|---|---|
| ~1k | pending | avant batching | pending | n/a — no batching | pending | pending | pending | pending |
| ~1k | pending | après batching | pending | 32 (ou valeur baissée) | pending | pending | pending | pending |
| ~10k | pending | avant batching | pending | n/a — no batching | pending | pending | pending | pending |
| ~10k | pending | après batching | pending | 32 (ou valeur baissée) | pending | pending | pending | pending |
| ~50k | pending | avant batching | pending | n/a — no batching | pending | pending | pending | pending |
| ~50k | pending | après batching | pending | 32 (ou valeur baissée) | pending | pending | pending | pending |

Contexte de run : date pending · machine pending · TauriTavern build pending · VectTauri build pending · `builtin_collection_cache_max` 4 (défaut) · auto-sync on · corpus IDF on.

---

## 5. Index des sources consolidées

Chaque fichier ci-dessous a été lu, synthétisé dans ce document (§1 historique, §2 bugs, §3 suggestions), puis supprimé. L'historique git les conserve. Exception : deux plans du 15/12 sont encore présents dans `docs/superpowers/plans/` — `2026-12-15-eventbase-deleted-messages-memory.md` (non suivi) et `2026-12-15-qdrant-prod-tests-scroll-range-index.md` (suivi) — hors de la règle « un seul lieu » ; ils documentent la Phase 0 et sont à replier ici à son issue.

**Audits RP et benchmark (`docs/`, 5 fichiers)** — `audit-rp-2026-12-13.md` (5 findings + limites restantes → §1.3/§2) · `audit-rp-phase2.md` (4 bugs reproduits, corrigés dans le fichier → §1.3) · `audit-rp-phases9-15.md` (vérification TauriTavern réelle phases 9-15, mesures 64k/long → §1.3/§1.7) · `audit-rp-rollback-2026-12-14.md` (5+1 findings rollback corrigés → §1.3/§2.4) · `benchmark-rp-phase3.md` (budget partagé 100→12 000 msgs → §1.3/§1.7).

**Plans (`docs/superpowers/plans/`, 13 fichiers consolidés + 2 du 15/12 encore présents, voir ci-dessus)** — route abandonnée, étiquettes courant/antérieur, variété d'événements, indices de présence, réutilisation swipe (09/12, exécutés — preuves dans les audits ultérieurs) ; auto-sync nouveaux chats (10/12, exécuté) ; Phase 0 (83 cases, exécutée, mergée PR #1 `e1a6e13d` — sa décision rerank 3.0 a été remplacée le 13/12, voir §2.1) ; Lot A (50 cases) ; Lot B (46 cases) ; scene-memory-budget (exécuté) ; scene-budget tête-à-tête (exécution non confirmée dans les docs — le profil dialogue reste à vérifier dans le code) ; plans perf Phase 2 et Phases 3-5 du 14/12 (exécutés le jour même — leur contenu utile : seuils, shortcuts, minors différés repris en §2.7/§3). Détail par fichier : §1.3.

**Specs (`docs/superpowers/specs/`, 11 fichiers)** — designs des plans ci-dessus. Contenu unique préservé ici : gardes anti-résumé de la route abandonnée (§2.4) ; familles de clés de sujet et supersession renvoyée (§3.1 n°5) ; justification du 0,15 de variété ; limites présence/swipe connues (§2.4) ; cas limites auto-sync nouveaux chats ; backlog explicite Phase 0 (M2/M9/M10/M11/S/Q/R — §2.5/§2.7) ; décisions Lot B (rate-limit 60, breaker 5/60 s, autorité `owner`, collision change-numbers documentée — §2.3/§2.5) ; formules scene-budget et calibrage 0,75 à revoir (§2.4) ; profil dialogue tête-à-tête (§1.3).

**Racine (2 fichiers)** — `RAPPORT-AUDIT.md` (audit du 7/12 mis à jour jusqu'au 11/12 : portage sain d'upstream, 22 points et écarts shim — statuts FAIT/PARTIEL repris §1.3/§2.3) · `RAPPORT-AUDIT-annexe-idees.md` (37 fiches idées vérifiées, gelé au 7/12 — les 32 encore ouvertes sont en §3.5, les 2 écartées aussi).

**Recherche (`vecttauri-research/`, 23 fichiers)** — audits du 4/12 (transport/backends : cartographie des 43 fichiers racine runtime, verdicts par fiche ; moteur mémoire RP : preuve gate par gate et divergences README↔HEAD ; critique recherche : les 5 contraintes RP long-cours de §1.4) ; rapports (recherche OpenCode 21 leviers dont les rangs 1–5/7/8/10–13 faits dès le 4 déc. et les interdictions de §3.6 ; journal de travaux déc. 2026 : preuves avant/après Phase 0/1 — 54,8 ms→0,5 ms, ~50→10 appels de liens ; documentation complète+roadmap : seule architecture complète du corpus, exécutée par H0 ; bilan H0 du 6/12 ; rapport final du 12/12 : ossature de ce document — 80 findings, formules, coûts, backlog F-A→F-AC) ; notes brutes du 12/12 (preuves `fichier:ligne` des findings retrieval/appels/backends/sécurité, statuts re-vérifiés de tout l'existant, runs de tests datés dont le crash reproduit `validateLLMConfig` §2.2, concurrents sourcés, papiers classés, cartographie des coûts, équations exactes) ; notes du 4/12 (écosystème, long-context, architectures mémoire, performance — sources primaires derrière la synthèse).

**Registre de benchmarks (`Doc/technical/benchmarking.md`, ~3 000 lignes)** — registre T41–T60 (nov.–déc. 2026) : les chiffres qui comptent sont en §1.7 ; le protocole de mesures du magasin intégré est en §4 ci-dessus ; les tables scène par scène restent dans l'historique git.

**Orphelins (`Doc/*.txt`, 5 fichiers)** — listes de stop-words CN/ZH/JP/KR et snippets console `check_collection_size.txt` : aucun `.md` ne les référençait et le code charge ses propres listes ; supprimés avec le corpus.

---

## 6. Documents vivants conservés

Ces fichiers restent la documentation produit et de référence — ce document ne les remplace pas, il les indexe :

- **`README.md`** — manuel produit complet (interface, réglages, RP, FAQ) + journal des modifications résumé (§25). Les traductions `README_JP/KR/ZH.md` sont des traductions de l'ancien README VectFox, figées et périmées (plugin serveur encore présenté comme requis) — à retraduire ou retirer un jour, non touchées ici.
- **`Doc/getting-started/`** (install, first-setup, qdrant-local, faq, types-of-memory, writing-lorebook-entries) — guides de démarrage vivants.
- **`Doc/features/`** (eventbase, search, recent-memory, vectorizing, multi-language, slash-commands, lorebase, entity-lore, story-arc, recall-lab, action-page-tools) — documentation des fonctionnalités. Défauts périmés de `eventbase.md`, fausse mention de Pick limit 12 et liste « 4 tools » corrigés le 17/12 (Phase 0), `recall-lab.md` ajouté, gardés par `tests/docs-truth.test.js`.
- **`Doc/developers/public-api.md`** — référence de l'API publique (référence dev vivante).
- **`Doc/technical/`** restants (`auto-sync.md`, `collection_helper.md`, `dev_helper.md`, `hybrid-backend-comparison.md`) — notes techniques internes vivantes mais hétérogènes ; `benchmarking.md` est consolidé ci-dessus (§1.7 et §4). `auto-sync.md` décrit le nettoyage des suppressions de la Phase 0.
- **`GEMINI.md`** — stub d'import pour Gemini, désormais pointé vers `README.md` et `Doc/HISTORIQUE-ET-ROADMAP.md` (le `CLAUDE.md` absent qui le cassait a été retiré le 17/12).

**Règle pour la suite :** toute nouvelle documentation d'historique, d'audit, de mesure ou de roadmap s'ajoute à ce document (§1 pour le fait, §2 pour les bugs, §3 pour les idées, §4 pour les mesures). Les documents ci-dessus ne changent que pour décrire le produit courant.
