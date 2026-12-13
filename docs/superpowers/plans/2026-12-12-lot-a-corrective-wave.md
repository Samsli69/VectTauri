# Lot A — Vague corrective post-bug-hunt Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Corriger les bloquants pré-push confirmés par la chasse aux bugs ×49 (P0 CI + incomplétudes Phase 0 + destructifs P1), puis pousser la branche et prouver le job CI réel.

**Architecture:** Dix correctifs ciblés W1–W10 (Task 1..10), chacun TDD + reviewer frais. Exécution en deux vagues pour les conflits de fichiers partagés (voir design) : vague 1 parallèle = Task 1,5,6,7,8,9,10 ; vague 2 = Task 2, puis Task 3+4 en parallèle.

**Tech Stack:** JavaScript ESM, vitest 4, eslint 9, Qdrant Docker (6343 jetable / 6333 lecture), Ollama Docker (bge-m3 + mxbai-embed-large 1024d), SillyTavern cloné épinglé (`~/SillyTavern-phase0`, `ST_ROOT`).

**Spec:** `docs/superpowers/specs/2026-12-12-lot-a-corrective-design.md` ; preuves : notes `bug-hunt-*.md` du workspace SDD Phase 0.

## Global Constraints

- TDD strict : RED vu échouer pour la bonne raison → implémentation minimale → suite ciblée puis complète vertes avant commit.
- Aucun renommage public (`VectFox`, `vectfox_*`, `/vf-*`, `extension_settings.vecttauri`), aucune dépendance nouvelle, aucun changement de schéma 1.4.
- Mesures réelles §2bis autant que le design l’exige par tâche ; écarts écrits, jamais maquillés.
- Un commit par tâche sur `feat/audit-phase0-20261212`, chemins explicites si arbre partagé ; **aucun push avant le gate de vague** (push borné autorisé ensuite, aucun merge).
- `npm test` complet vert avant la fin de vague ; les hunts P1 hors Lot A restent backlog tracé Phase 1/2.

## Review Focus

1. **Collection mixte A+B même dimension** → requête A ne score jamais les vecteurs B et inversement, sur builtin comme plugin (T6 fini).
2. **Import overwrite dont la purge échoue** → l’import échoue proprement ou restaure, jamais de merge hybride rapporté comme succès ; rollback restaure aussi le pointeur de progression.
3. **Événements sans `event_id` nominal** (`""`, absent, numérique vs chaîne) → jamais d’effondrement collectif ni de doublon d’identité.
4. **Terme titre-seul en mode corpus-IDF par défaut** → score strictement positif comparable au mode local.
5. **Push de branche → job CI `phase0` réel** → eslint ne traverse pas le checkout SillyTavern du workspace ; le job va jusqu’au bout (gates + 2× vitest) vert.

---

### Task 1: W1 — ESLint ignore le checkout SillyTavern du workspace CI (P0)

**Files:** Modify: `eslint.config.js` ; Test: reproduction manuelle + `npm run lint`

**Interfaces:** Consumes: `.github/workflows/phase0-ci.yml` (checkout ST dans `./SillyTavern`) inchangé. Produces: `eslint .` vert avec un répertoire `SillyTavern/` présent dans le workspace.

- [x] **Step 1: Reproduire** — Créer un lien symbolique temporaire `SillyTavern -> /home/sam/SillyTavern-phase0` dans le worktree (git-ignoré via l’exclusion locale ou supprimé après), lancer `npx eslint .` : Expected FAIL (« rule 'playwright/no-networkidle' was not found » dans ST).
- [x] **Step 2: Implement** — Ajouter `SillyTavern/**` aux ignores eslint (style existant du fichier) ; aucun autre changement de règles.
- [x] **Step 3: Verify** — Même commande : PASS ; `npm run lint` PASS ; supprimer le lien symbolique ; `git status` propre hors `eslint.config.js`.
- [x] **Step 4: Commit** — `fix(ci): ignore the in-workspace SillyTavern checkout in eslint`

### Task 2: W2 — T6 fini : poinçon par enregistrement, provenance préservée, filtre plugin (vague 2)

**Files:** Modify: `src/features/vector-backend/builtin-similharity.js`, `src/features/vector-backend/standard.js`, `src/features/vector-backend/builtin-qdrant.js`, `src/features/vector-backend/qdrant.js` et/ou `src/features/vector-backend/vector-api.js`, `src/features/collections/collection-export.js` (insert fork/import uniquement)
- Test: `tests/embedding-model-mismatch.test.js` étendu + nouveau cas mixte

**Interfaces:**
- Consumes: filtre T6 existant (clé composite source+modèle, absent/'' = scoré) sur builtin-qdrant dense.
- Produces: chaque enregistrement Standard porte `embeddingSource`/`embeddingModel` quand connus ; l’insert fork/import/édition préserve les valeurs portées par le point ; le chemin plugin Node Qdrant applique le même drop client + compteur `embeddingModelMismatches` ; le registre vectra expose les modèles vus sans écraser à chaque insert.

- [x] **Step 1: Failing tests** — (a) Standard builtin : insert A puis B même collection même dimension ⇒ requête A ne score que les records A (aujourd’hui : registre=B, tout rejeté ou tout scoré) ; (b) fork/import : point porteur modèle A inséré sous modèle courant B ⇒ payload conserve A et le filtre le détecte ; (c) chemin plugin (`qdrant.js` mocké ou vector-api) : résultats portant un autre modèle présent ⇒ droppés + compteur, absents conservés.
- [x] **Step 2: Verify RED** — `npx vitest run tests/embedding-model-mismatch.test.js` Expected: FAIL (a/b/c).
- [x] **Step 3: Implement** — Poinçonner par enregistrement à l’insert Standard (source/modèle de la requête, là où `chunkPayload` est construit ou dans le shim) ; registre : ensemble additif des modèles vus (garder `entry.model` pour les consommateurs existants — grep tous les lecteurs avant de changer la forme) ; insert builtin-qdrant : ne ré-écrire `embeddingSource/Model` que si absents du payload porté ; filtre plugin : drop client dans `qdrant.js` sur les chemins query/hybrid (ou central `vector-api.js` si tous les produits portent le payload — inspecter et justifier).
- [x] **Step 4: Verify GREEN + mesure réelle** — Ciblés verts ; puis mesure Ollama réelle (bge-m3/mxbai 1024d, Qdrant2 jetable) : collection mixte A/B ⇒ requête A ne retourne que A, requête B que B, compteurs consignés (même protocole que T6, avant = comportement actuel de main de la vague si mesurable sans revert : sinon baseline = tests RED).
- [x] **Step 5: Commit** — `fix: stamp embedding provenance per record and filter cross-model hits on every Qdrant path`

### Task 3: W3 — Import : purge initiale `false` honorée + rollback restaure eventbaseProgress (vague 2, après Task 2)

**Files:** Modify: `src/features/collections/collection-export.js` ; Test: `tests/collection-import-rollback.test.js`

**Interfaces:**
- Consumes: `purgeVectorIndex` (retourne `false` sans throw, `vector-api.js:1095-1100`), rollback T5 existant.
- Produces: purge initiale en échec ⇒ import avorte avant tout insert (collection d’origine intacte) ; rollback réussi ⇒ `eventbaseProgress` restauré à son snapshot pré-import (pas seulement les points).

- [x] **Step 1: Failing tests** — (a) purge initiale retourne `false` ⇒ `importCollection` échoue, zéro insert, collection d’origine intacte (aujourd’hui : merge hybride « succès ») ; (b) rollback après échec d’insert ⇒ `eventbaseProgress` du registry restauré au snapshot (marqueur/tip/fenêtres), pas seulement les points.
- [x] **Step 2: Verify RED** — Expected: FAIL (a) purge ignorée ; (b) progress perdu.
- [x] **Step 3: Implement** — Tester le retour booléen de la purge initiale comme le rollback le fait déjà (`purged === false`) ; capturer `eventbaseProgress` dans le snapshot pré-purge et le restaurer dans le chemin de rollback (y compris arrêt utilisateur) ; échec toujours rapporté.
- [x] **Step 4: Verify GREEN** — Ciblés import/rollback verts ; mesure réelle : réutiliser le harnais `verify-t5/` du workspace SDD Phase 0 sur Qdrant2 si applicable (purge forcée en échec simulé + comptage avant/après), sinon écart écrit.
- [x] **Step 5: Commit** — `fix: honor initial purge failure on import and restore sync progress on rollback`

### Task 4: W4 — Discovery : zombie madeForNewChat + probe sur le backend de l’entrée (vague 2, après Task 2)

**Files:** Modify: `src/features/collections/collection-loader.js`, `src/features/collections/collection-metadata.js`, routage probe dans `standard.js`/`qdrant.js` si nécessaire
- Test: `tests/collection-discovery-unreachable.test.js` étendu + nouveau cas provenance backend

**Interfaces:**
- Consumes: T14 (`unreachable` sur 5xx jamais élagué), T9 (clear à la découverte vue).
- Produces: absence **définitive** (404 explicite) d’une collection `madeForNewChat` jamais vue ⇒ flag effacé (plus d’exemption cleanup/clés zombies) ; `probeCollection` sonde via le backend/source de l’entrée registre, pas les réglages courants.

- [x] **Step 1: Failing tests** — (a) entrée `madeForNewChat` + probe 404 définitive ⇒ flag effacé, cleanup peut ensuite purger métadonnées/locks ; (b) 5xx/timeout ⇒ flag **conservé** (non-régression T14) ; (c) entrée registre `vectra:` avec réglages courants backend=qdrant et plugin HS ⇒ probe routée vectra (pas Qdrant), pas d’élagage sur réponse Qdrant vide.
- [x] **Step 2: Verify RED** — Expected: FAIL (a)(c) ; (b) déjà vert (garde T14).
- [x] **Step 3: Implement** — Effacer le flag uniquement sur le chemin absent-prouvé ; router la sonde depuis les champs d’identité de l’entrée registre (inspecter la forme exacte avant de coder) ; **ne jamais** régresser l’invariant T14 (5xx ⇒ unreachable ⇒ ni élagage ni effacement).
- [x] **Step 4: Verify GREEN + mesure** — Ciblés discovery/metadata verts ; mesure proxy 404/500 du harnais `verify-t14/` si applicable, sinon tests d’intégration consignés comme mesure.
- [x] **Step 5: Commit** — `fix: clear new-chat flags only on proven absence and probe entries on their own backend`

### Task 5: W5 — Dédup identité : garde event_id vide + keeper par cosinus (vague 1)

**Files:** Modify: `src/features/eventbase/eventbase-retrieval.js` ; réutilise `eventSimilarityOf` (`eventbase-search.js`) sans le modifier sauf justification
- Test: `tests/eventbase-retrieval.test.js` (nouveaux cas identité)

**Interfaces:**
- Consumes: `eventSimilarityOf` (vectorScore d’abord).
- Produces: identité normalisée (`String()` sur hash/id, vide/absent ⇒ jamais de clé commune fallacieuse) ; keeper = copie au meilleur score de similarité (pas `.score` fusionné).

- [x] **Step 1: Failing tests** — (a) deux événements `event_id:""` distincts ⇒ les deux conservés (aujourd’hui : collapse au premier) ; (b) même événement en A1 (`score` combiné 0,5·cos+0,5·BM25norm, deux copies cos 0,9 vs 0,6) ⇒ keeper = copie cos 0,9 ; (c) `_hash` numérique `123` vs chaîne `"123"` même événement ⇒ 1 copie.
- [x] **Step 2: Verify RED** — Expected: FAIL (a)(b)(c).
- [x] **Step 3: Implement** — Normaliser la clé d’identité (`String(...)`, traiter `""`/absent comme pas d’identité ⇒ fallback hash canonique existant sans écraser les autres) ; keeper par `eventSimilarityOf` ; ne pas toucher à l’échappatoire 0,75 dans cette tâche (finding séparé, noté au rapport si le keeper change son comportement — le documenter).
- [x] **Step 4: Verify GREEN** — Ciblés retrieval verts.
- [x] **Step 5: Commit** — `fix: stop identity dedup collapsing id-less events and keep the best-cosine copy`

### Task 6: W6 — Compaction : transférer les pins Core Facts vers les remplaçants (vague 1)

**Files:** Modify: chemin de compaction (`eventbase-store.js` et/ou `eventbase-event-edits.js` selon où `deleteEventPoints` est appelé pour la compaction — inspecter)
- Test: nouveau cas dans `tests/eventbase-compaction-core.test.js` ou le fichier store le plus proche

**Interfaces:**
- Consumes: `movePinsOffReplacedEvents` du chemin live (même sémantique : pin transféré au remplaçant du même span).
- Produces: répéter un événement épinglé compacté ⇒ le pin suit le remplaçant conservé ; hash fantôme supprimé du registre de pins ; aucun pin vers un hash inexistant après compaction.

- [x] **Step 1: Failing test** — Événement épinglé (y compris auto-épinglé) remplacé par compaction ⇒ après compaction, `fetchCoreFacts` contient le remplaçant (aujourd’hui : hash manquant sauté en silence, Core Fact perdu).
- [x] **Step 2: Verify RED** — Expected: FAIL (pin perdu).
- [x] **Step 3: Implement** — Dans le chemin de suppression de la compaction, transférer les pins des repeats vers le remplaçant conservé de la fenêtre (même règle que le live) **avant** suppression des points ; si aucun remplaçant (fenêtre vide), retirer le pin proprement.
- [x] **Step 4: Verify GREEN** — Ciblés compaction/store/pins verts.
- [x] **Step 5: Commit** — `fix: move core-fact pins to replacements during compaction instead of orphaning them`

### Task 7: W7 — Planner : vérifier les collections live avant l’appel payé (vague 1)

**Files:** Modify: `src/features/eventbase/agentic-retrieval.js` ; Test: `tests/agent-mode-planner.test.js`

**Interfaces:** Produces: `liveCollectionIds` vide ⇒ retour précoce **avant** `callLlmForJson`, pré-search/agregats inchangés.

- [x] **Step 1: Failing test** — `liveCollectionIds: []` (+ archives présentes) ⇒ `postChatCompletion`/`callLlmForJson` jamais appelé, résultat = pré-search (aujourd’hui : appel payé puis `return null`).
- [x] **Step 2: Verify RED** — Expected: FAIL (appel effectué).
- [x] **Step 3: Implement** — Remonter le test existant (`:400-405`) avant l’appel planner, au niveau du pré-check connexion déjà sans coût ; aucun autre changement de flux.
- [x] **Step 4: Verify GREEN** — Planner + agentic ciblés verts.
- [x] **Step 5: Commit** — `fix: check live collections before paying for the AgentMode planner call`

### Task 8: W8 — PNG : borne totale par fichier sur tous les chunks texte (vague 1)

**Files:** Modify: `src/features/collections/png-export.js` ; Test: `tests/png-decompression-bound.test.js` étendu

**Interfaces:** Consumes: plafond 128 Mio par tentative zTXt de T10. Produces: budget **total** de sortie décompressée par fichier (tous chunks texte, tEXt/zTXt/iTXt) au-delà duquel extraction échoue proprement ; branche tEXt bornée comme zTXt.

- [x] **Step 1: Failing tests** — (a) fichier à plusieurs chunks texte dont le total dépasse le budget alors que chaque chunk seul passe ⇒ erreur propre bornée ; (b) gros chunk montant tEXt-like non compressé au-delà du budget ⇒ erreur propre (aujourd’hui : non plafonné).
- [x] **Step 2: Verify RED** — Expected: FAIL (a)(b) — harnais compteur sans allocation réelle comme T10.
- [x] **Step 3: Implement** — Compteur cumulatif de sortie par fichier passé aux passes de décompression/lecture des chunks texte ; dépassement ⇒ même erreur propre que le plafond T10 ; chemins heureux inchangés (tests PNG existants verts).
- [x] **Step 4: Verify GREEN** — Ciblés png verts ; mesure compteur consignée (avant : total > budget accepté ; après : arrêt au budget).
- [x] **Step 5: Commit** — `fix: bound total PNG text-chunk output per file, not only per zTXt attempt`

### Task 9: W9 — Corpus-IDF : repli pour terme absent de la map (titre-only) (vague 1)

**Files:** Modify: `src/features/keyword-search/bm25-scorer.js` (et `corpus-stats.js` seulement si la voie choisie l’exige — justifier)
- Test: `tests/bm25-scorer.test.js` + `tests/corpus-stats*.test.js`

**Interfaces:** Consumes: mode corpus (`bm25_use_corpus_idf` défaut ON) où `idf.get(token)` peut être absent. Produces: terme absent de la map corpus ⇒ IDF de repli documenté (jamais 0 par accident pour un terme présent dans le document).

- [x] **Step 1: Failing test** — Document avec terme titre-seul (`fieldBoosting` A2 ou corpus map construite sur `text` seul) ⇒ score du terme > 0 et comparable au mode local (aujourd’hui : 0,0 en corpus, 6,08 en local sur la sonde du hunt 43).
- [x] **Step 2: Verify RED** — Expected: FAIL (score 0 en mode corpus).
- [x] **Step 3: Implement** — Repli minimal motivé par le test (plancher δ de la formule OU df locale des candidats pour les seuls termes absents — choisir selon l’effet sur les termes ubiquitaires présents dans la map, le documenter au rapport) ; ne pas changer la construction corpus-stats dans cette tâche sauf justification.
- [x] **Step 4: Verify GREEN** — BM25/corpus ciblés verts ; sonde avant/après consignée au rapport.
- [x] **Step 5: Commit** — `fix: give corpus-absent terms an IDF fallback instead of zeroing title-only matches`

### Task 10: W10 — Browser : relayer `truncated` dans toasts et dialogue d’import (vague 1)

**Files:** Modify: `src/features/database-browser/database-browser.js` (+ helper `*-core` minimal si le pattern du dossier l’exige pour tester)
- Test: fichier de test browser/core le plus proche

**Interfaces:** Consumes: `truncated` + compteurs du résultat d’export T5. Produces: export tronqué ⇒ toast explicite (JSON/PNG/bulk) ; dialogue d’import overwrite lit le drapeau du fichier **avant** confirmation destructrice et avertit.

- [x] **Step 1: Failing tests** — (a) résultat d’export `truncated:true` ⇒ le message/toast construit contient l’avertissement + le compteur porté ; (b) dialogue d’import recevant un fichier marqué tronqué ⇒ avertissement présent avant `importCollection({overwrite:true})`.
- [x] **Step 2: Verify RED** — Expected: FAIL (drapeau jamais lu côté browser).
- [x] **Step 3: Implement** — Lire et relayer le drapeau aux 3 toasts d’export et dans le dialogue d’import pré-overwrite (même wording que le progressTracker T5 si possible) ; extraction d’un helper pur seulement si nécessaire pour tester sans DOM complet.
- [x] **Step 4: Verify GREEN** — Ciblés browser verts.
- [x] **Step 5: Commit** — `fix: surface truncated exports in the browser toasts and import dialog`

---

## Exécution et revues (rappel SDD)

Setup : ce plan + le design committés (`docs(sdd): lot A design and plan`) ; ledger de vague dans le workspace SDD Phase 0 (section dédiée). Vague 1 parallèle : Task 1, 5, 6, 7, 8, 9, 10 (implémenteurs frais, fichiers disjoints, chemins explicites). Vague 2 : Task 2, puis Task 3 + Task 4 en parallèle. Chaque tâche : brief → implémenteur TDD → reviewer frais (spec+qualité) → fix loop bornée si Critical/Important → ledger. Gate de vague : review globale courte sur le diff Lot A + `npm test` strict frais (`ST_ROOT` réel + `CI=true`) → push borné de la branche → job CI réel `phase0` vert à confirmer. Aucun merge sans feu vert séparé.
