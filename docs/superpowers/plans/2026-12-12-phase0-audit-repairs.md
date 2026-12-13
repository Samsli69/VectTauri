# Phase 0 — Correctifs d’audit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Réparer les défauts de sémantique des scores, de perte de données et de sécurité minimale prouvés par l’audit du 2026-12-12 (items 0.1–0.11 de la roadmap), sans changer l’API publique ni le schéma 1.4.

**Architecture:** Correctifs ciblés, un par domaine fonctionnel, chacun derrière ses tests existants ou nouveaux dans le style du repo (`tests/*.test.js`, vitest, modules `*-core.js` quand un nouveau helper pur est nécessaire). Aucune dépendance nouvelle ; seul ajout de fichiers : le vendor jieba classique (T7).

**Tech Stack:** JavaScript ESM (navigateur/WebView), vitest 4, eslint 9, knip, dependency-cruiser, jscpd, GitHub Actions (T13).

**Spec:** `docs/superpowers/specs/2026-12-12-phase0-audit-repairs-design.md` — le plan s’argumente depuis ce design et depuis le rapport d’audit `vecttauri-research/reports/Audit VectTauri extension LLM.md` (§12 Phase 0, §4). En cas de conflit, le design tranche, puis le rapport.

## Global Constraints

- TDD strict pour chaque tâche : écrire le test, le voir échouer pour la bonne raison, implémenter le minimum, suite du fichier puis suite complète vertes.
- Aucun renommage des noms publics : objet `VectFox`, événements `vectfox_*`, slash commands `/vf-*`, namespace `extension_settings.vecttauri` inchangés.
- Aucune nouvelle dépendance npm ; aucun changement de schéma d’événements (1.4) ; aucun changement de la tokenisation de requête (Phase 2).
- Un commit par tâche sur la branche de phase, style du repo (`fix: …`) ; **aucun merge** sans feu vert séparé. **Push borné autorisé** (décision utilisateur 2026-12-12) : uniquement la branche de phase, uniquement pour déclencher la CI de T13.
- **Provisioning bloquant** (décision utilisateur 2026-12-12) : aucun dispatch d’implémenteur tant que les environnements réels du design §2bis ne sont pas réunis et prouvés au ledger.
- `npm test` complet vert avant la review finale (les gates hôte peuvent sortir en SKIP explicite en local, jamais en CI après T13).
- Ne jamais hart-coder un nom de modèle, d’hôte ou d’URL au-delà de ce que le code actuel contient déjà.
- **Mesures réelles obligatoires** (design §2bis) : chaque tâche mesurable a une **baseline avant** et une **mesure après** par le même protocole, en environnement réel (Qdrant réel, SillyTavern réel, modèles réels, export réel), chiffres bruts dans le rapport de tâche. Un test mocké vert ne suffit pas à marquer la mesure comme faite ; l’impossibilité est consignée explicitement au ledger. Aucun contenu de chat réel ne quitte la machine.

## Review Focus

Les cinq entrées les plus susceptibles de mordre, chacune épinglée par un test dans la tâche propriétaire :

1. **Événement hérité sans `importance` ni `source_window_end`** → comportement attendu identique en JS et en natif (jamais exclu en natif, jamais bonus maximal) — test T1.
2. **Changement d’URL Qdrant en pleine session** → écritures sur le **nouveau** serveur uniquement, jamais l’ancien — test T4.
3. **Échec réseau au milieu d’un import overwrite** → collection d’origine intacte (ou partiel purgé proprement), jamais de moitié silencieuse — test T5.
4. **Réutilisation de vecteurs du modèle d’embedding A avec le modèle B (même dimension)** → refus/ré-embedding visible, jamais de score absurde injecté — test T6.
5. **Settings corrompus (valeurs non-string, champs de clés legacy)** → erreur propre `{ok:false}` / migration, jamais de crash ni de clé en clair persistante — tests T8 et T12.

---

## Structure des fichiers

| Fichier | Tâches | Rôle du changement |
|---|---|---|
| `src/features/vector-backend/builtin-qdrant.js` | T1, T6 | Échelle rerank natif + défauts champs manquants ; filtre `embeddingModel` |
| `src/features/eventbase/eventbase-retrieval.js` | T1, T3 | `rerankParams.rrfScoreScale` émis ; scoring JS sur poids coercés |
| `src/features/keyword-search/bm25-scorer.js` | T2, T7 | `dedupe:false` à l’index ; chargeur jieba local (plus de CDN) |
| `src/vendor/jieba-classic/*` (nouveau) | T7 | WASM/JS du module jieba classique vendorisé |
| `src/features/settings-panel/settings-panel.js` | T4 | Reset backend sur changement host/port/URL |
| `src/features/vector-backend/tokenizer-lock.js` | T4 | Clé de cache sentinel avec URL |
| `src/features/vector-backend/backend-registry.js` | T4 | Réutilise `resetBackendHealth()` existant (aucune signature nouvelle) |
| `src/features/collections/collection-export.js` | T5, T11 | Snapshot/rollback d’import, warning export tronqué, timeouts fetch |
| `src/features/vector-backend/builtin-similharity.js` | T6 | Comparaison du modèle stocké avant scoring Standard builtin |
| `src/features/vector-backend/builtin-embedding.js` | T8 | Arrêt de la lecture prioritaire des champs legacy (−2 sites) |
| `src/shared/api-keys.js` | T8 | Drain des deux champs legacy dans `migrateLegacyApiKeys` |
| `src/features/eventbase/new-chat-auto-sync.js`, `src/features/collections/collection-metadata.js`, `src/features/collections/collection-loader.js` | T9 | Reset `madeForNewChat` au moment sûr |
| `src/features/vector-backend/builtin-store.js` | T9, T4(lecture) | `saveSettingsDebounced` sur `global*` ; probe TT ne gardant que les positifs |
| `src/features/collections/png-export.js` | T10 | Borne de sortie de décompression + bornes `parseChunks` |
| `src/features/vector-backend/standard.js`, `src/features/eventbase/eventbase-extractor.js`, `src/features/llm-provider/llm-provider-call.js` | T10 | Dumps `warn` → `trace` (3 sites) |
| `src/shared/html-escape.js` | T10 | `escapeHtmlAttribute` : `String(value ?? '')` |
| `src/features/diagnostics/production-tests.js` | T10 | Sweep limité aux collections créées pendant le run |
| `src/features/slash-commands/slash-commands.js` | T11 | Confirmations `/vf-search`, `/vf-enable` |
| `src/features/collections/collection-loader.js`, `src/features/database-browser/chunk-visualizer.js` | T11 | Timeouts fetch (`AbortSignal.timeout`) |
| `src/features/vector-backend/standard.js`, `src/features/collections/collection-loader.js` | T14 | Discovery : 5xx = unreachable, jamais élagué |
| `src/features/llm-provider/llm-config-validation.js` | T12 | Coercion défensive non-string |
| `tools/sillytavern-folder.mjs`, `tools/check-host-imports.mjs`, `tools/check-profile-request-signal.mjs`, `vitest.config.js`, `.github/workflows/phase0-ci.yml` (nouveau) | T13 | Candidat Linux, mode strict CI, seuils couverture, workflow CI |
| `tests/*` (nouveaux ou étendus, un par tâche) | T1–T13 | Preuve TDD de chaque tâche |

---

### Task 0: Préflight amont (item 0.11 — vérification, aucun commit de code)

**Files:** aucun fichier modifié ; résultat consigné dans le ledger SDD (`<workspace>/progress.md`).

**Interfaces:**
- Consumes: remotes `vectfox` (KritBlade/VectFox) et `upstream` (lunarcadedigital/VectTauri) déjà configurées.
- Produces: pour chaque tâche T1–T13, la mention « amont a déjà fixé / amont n’a pas fixé / amont injoignable » + commits amont pertinents.

- [x] **Step 1: Fetch et comptage** — Run: `git fetch vectfox && git fetch upstream` (fetchs séparés — un seul fetch multi-remotes échoue, constat T0) puis `git rev-list --count HEAD..vectfox/Dev` et `git log --oneline HEAD..vectfox/Dev -- <fichiers des tâches>`. Expected: liste (éventuellement vide) des commits amont touchant les fichiers de la phase. (Rappel T0 : le comptage par hash surestime les non-portés fonctionnels ; l’arbitrage se fait par grep du tip `vectfox/Dev`, pas par le comptage.)
- [x] **Step 2: Arbitrage par fichier** — Pour chaque finding hérité (01-1, 01-2, 01-4, 01-5, 01-8, M1–M11), noter dans le ledger : corrigé en amont (porter) / présent en amont aussi (fix local à reporter) / injoignable. Aucun code ici.
- [x] **Step 3: Règle de la phase** — Si un fix amont est portable tel quel, la tâche correspondante l’applique avec attribution dans le message de commit ; sinon elle implémente depuis le design. Consigner la décision par tâche dans le ledger avant dispatch.

### Task 1: Échelle du rerank natif + champs manquants (0.1)

**Files:**
- Modify: `src/features/vector-backend/builtin-qdrant.js:1083,1091-1112` (défaut + filtres formule)
- Modify: `src/features/eventbase/eventbase-retrieval.js:691-698` (`rerankParams` inclut `rrfScoreScale`)
- Test: `tests/builtin-qdrant.test.js` (étendre le test de forme de requête rerank, ~:760) + nouveau cas events sans champs

**Interfaces:**
- Consumes: `rerankParams` produit par eventbase-retrieval ; poids défaut 0,55/0,20/0,15/0,10 (`src/index.js:382-385`).
- Produces: `rerankParams.rrfScoreScale` (number, défaut émis `3.0`) consommé par le builtin ; sémantique « champs manquants » identique JS/natif.

- [x] **Step 1: Write the failing tests** — (a) la forme de requête native émise contient `rrfScoreScale: 3` (ou le défaut builtin appliqué quand absent) ; (b) un point sans `importance`/`source_window_end` n’est pas exclu par la formule native (même issue que le chemin JS, qui conserve : `retrieval.js:818`).
- [x] **Step 2: Run to verify failure** — Run: `npx vitest run tests/builtin-qdrant.test.js` Expected: FAIL (pas d’échelle émise / point exclu).
- [x] **Step 3: Implement** — Émettre `rrfScoreScale: 3.0` dans `rerankParams` ; défaut `3.0` côté builtin quand le champ est absent ; aligner les filtres/défauts de champs manquants sur le JS (défaut importance = celui du JS, `windowEnd` absent traité comme le JS `?? -1`).
- [x] **Step 4: Verify** — Run: `npx vitest run tests/builtin-qdrant.test.js tests/eventbase-retrieval.test.js` Expected: PASS.
- [x] **Step 4bis: Mesure réelle (avant/après)** — **Step 0 d’abord : baseline sur HEAD propre avant tout edit.** Protocole écrit au rapport (domaine de log `rerank` activé, invocation par génération ou `/vf-search`) : ≥10 recherches sur le chat de test, **médiane des ρ de Spearman + minimum rapportés**, overlap@20, sur collection **réelle** (Qdrant local réel). Refaire après le changement. Critère : médiane > 0,95 — si échec, **arrêter la tâche** et rapporter (ré-arbitrage prévu au design). Note : le test (b) de Step 1 ne prouve que la forme du filtre (le mock Qdrant n’évalue pas la formule) ; seule cette mesure prouve l’équivalence.
- [x] **Step 5: Commit** — `fix: scale native Qdrant rerank RRF score so cosine weight means what it says`

### Task 2: Vraie TF du BM25 client (0.2)

**Files:**
- Modify: `src/features/keyword-search/bm25-scorer.js:505-528` (`indexDocuments` : `dedupe:false`)
- Test: `tests/bm25-scorer.test.js` (nouveau cas TF réelle)

**Interfaces:**
- Consumes: `tokenize(text, {dedupe:false})` déjà supporté (encodeur sparse).
- Produces: `tf` réelle par terme dans l’index client A1/A2 ; aucun changement d’API.

- [x] **Step 1: Failing test** — Deux documents identiques sauf répétition d’un terme rare : le score du document répété est supérieur et la saturation borne l’écart (assertions chiffrées, pas seulement `>`).
- [x] **Step 2: Verify RED** — `npx vitest run tests/bm25-scorer.test.js` Expected: FAIL aujourd’hui (tf≡1 ⇒ scores égaux).
- [x] **Step 3: Implement** — Passer `dedupe:false` dans les trois tokenisations d'`indexDocuments` (titre, tags, contenu) ; `dl` suit la longueur réelle (lire :522-528) ; côté corpus-stats, `avgLen` sur longueur **brute** et `df` toujours dédoublonné (`src/features/vector-backend/corpus-stats.js:227,267`) pour ne pas biaiser `lengthNorm` (builder-check).
- [x] **Step 4: Verify GREEN** — même commande + `tests/bm25-overfetch-amount.test.js`, `tests/corpus-stats*.test.js` Expected: PASS (corpus-stats garde son dédoublonnage propre).
- [x] **Step 4bis: Mesure réelle (avant/après)** — **Step 0 : baseline sur HEAD propre.** Banc minimal : chunks d’un export local du chat de test comme documents, 30 questions réelles du chat comme requêtes, pertinence **binaire jugée à la main**, Recall@10 **macro-moyenné** sur les 30, même script jetable (workspace SDD, données locales) **avant** et **après**. Aucun seuil gain/arrêt en Phase 0 : le chiffre est rapporté même en baisse ; la décision de fond appartient au banc Phase 2.
- [x] **Step 5: Commit** — `fix: keep term frequency in client BM25 indexing instead of deduping it away`

### Task 3: Poids coercés dans le scoring JS (0.3)

**Files:**
- Modify: `src/features/eventbase/eventbase-retrieval.js:825-831,860-872` (utiliser les poids coercés calculés en :671-684)
- Test: `tests/eventbase-retrieval.test.js` (nouveau cas Standard sans plugin, scores backend à 0)

**Interfaces:**
- Consumes: `rerankWeights`/`effectiveCosine` déjà calculés en amont dans la même fonction.
- Produces: `debug.weights` = poids réellement appliqués dans tous les chemins.

- [x] **Step 1: Failing test** — Backend scores à 0 : le classement ne dépend pas du poids cosinus, `debug.weights.cosine === 0`, et l’ancre ne domine pas les autres signaux au-delà de son poids.
- [x] **Step 2: Verify RED** — `npx vitest run tests/eventbase-retrieval.test.js` Expected: FAIL (poids rapportés ≠ coercés).
- [x] **Step 3: Implement** — Remplacer la reconstruction `rawWeights` par les poids coercés en une source unique ; supprimer le calcul mort.
- [x] **Step 4: Verify GREEN** — même fichier + `tests/retrieval-budget.test.js` Expected: PASS.
- [x] **Step 5: Commit** — `fix: apply the coerced rerank weights in the JS scoring path`

### Task 4: Reset backend sur changement d’URL Qdrant (0.4)

**Files:**
- Modify: `src/features/settings-panel/settings-panel.js:1065-1088` (inputs host/port/URL → même reset que le toggle cloud :1046-1052)
- Modify: `src/features/vector-backend/tokenizer-lock.js:22,33-49` (clé cache sentinel : collection + baseUrl)
- Test: `tests/backend-manager.test.js` ou nouveau `tests/qdrant-url-reset.test.js` selon le pattern du fichier le plus proche

**Interfaces:**
- Consumes: `resetBackendHealth()` existant (backend-registry).
- Produces: toute modification host/port/URL ré-initialise registre + transport builtin.

- [x] **Step 1: Failing tests** — (a) changer l’URL dans le panneau appelle le reset (instance recréée) ; (b) deux URLs différentes ne partagent pas l’entrée de cache sentinel d’une même collection.
- [x] **Step 2: Verify RED** — commande du fichier de test Expected: FAIL.
- [x] **Step 3: Implement** — Reset + ré-init sur l’événement **`change`** (blur/Entrée), pas `input` (les handlers actuels sont en `input` :1067,1075,1084 — reset par frappe = thrash sur hôtes partiels) ; même séquence que le toggle cloud (:1046-1058), pas de nouvelle API. Le câblage reset est **extrait dans un `-core` testable** (pattern du repo ; `settings-panel.js` n’est importé par aucun test) et le test unitaire vise ce core. `tokenizer-lock.js` n’a pas accès au `baseUrl` (privé au builtin) : getter exporté du builtin passé en paramètre optionnel **et/ou** invalidation du cache sentinel au reset (`invalidateCollectionMetadata`, :60) — l’implémenteur choisit la voie la moins invasive et la justifie au rapport.
- [x] **Step 4: Verify GREEN** — fichier de test + `tests/backend-health.test.js`, `tests/tokenizer-lock*.test.js` s’il existe Expected: PASS.
- [x] **Step 4bis: Mesure réelle (avant/après)** — **Step 0 : baseline d’abord.** Deux Qdrant locaux réels (ports distincts) : créer une collection, écrire, changer l’URL dans le **vrai panneau TauriTavern**, écrire à nouveau, compter les points sur **chaque** serveur (avant : divergence reproduite = baseline ; après : tout sur le nouveau serveur). TauriTavern indisponible ⇒ écart écrit (pas de « chemin équivalent » non défini). Sorties d’inventaire des deux serveurs au rapport.
- [x] **Step 5: Commit** — `fix: reset Qdrant backend when host/port/URL changes instead of writing to the old server`

### Task 5: Import overwrite restaurable + export tronqué visible (0.6)

**Files:**
- Modify: `src/features/collections/collection-export.js:98,572-590,620-628,746-762`
- Test: `tests/collection-import-refuses-retired.test.js` (même famille) ou nouveau `tests/collection-import-rollback.test.js`

**Interfaces:**
- Consumes: chemin d’export/listage existant pour le snapshot ; validation H-3 existante inchangée.
- Produces: `importCollection` laisse la collection d’origine intacte après échec ; rapport d’export avec `truncated: boolean` + avertissement utilisateur.

- [x] **Step 1: Failing tests** — (a) backend mocké qui échoue au 2ᵉ lot d’insert : après l’échec, le contenu visible = snapshot d’origine ; (b) collection **absente** avant overwrite : l’import procède (snapshot vide ≠ erreur) ; (c) snapshot tronqué (>50 000) en overwrite : purge refusée avec message explicite ; (d) export atteignant exactement la limite 50 000 : `truncated:true` et avertissement émis (faux positifs assumés) ; (e) arrêt utilisateur pendant l’insert : snapshot restauré, pas seulement partiel purgé.
- [x] **Step 2: Verify RED** — Expected: FAIL (partiel visible / aucune mention de troncature).
- [x] **Step 3: Implement** — Avant purge : capturer le snapshot via le chemin d’export existant — collection absente ⇒ snapshot vide et on procède ; erreur réelle ⇒ abort avant de toucher ; snapshot tronqué en overwrite ⇒ refus explicite. Insert inchangé ; sur échec **ou arrêt utilisateur** : purger le partiel, réinsérer le snapshot (warn si le rollback est interrompu), erreur toujours rapportée. Export : comparer le nombre retourné à la limite et signaler (`truncated`).
- [x] **Step 4: Verify GREEN** — fichier de test + `tests/export-file-kind.test.js`, `tests/collection-delete-where-discovered.test.js` Expected: PASS.
- [x] **Step 4bis: Mesure réelle (avant/après)** — **Step 0 : baseline d’abord.** Export **réel ≥ 1 000 points** (≥10 lots de 100) d’une collection jetable dédiée, import en overwrite, **arrêt du serveur Qdrant local après confirmation du premier lot** (interruption déterministe, pas une course) : **avant** = partiel visible (baseline) ; **après** = contenu d’origine intact. Comptages de points avant/après des deux côtés au rapport.
- [x] **Step 5: Commit** — `fix: make collection import overwrite restorable and surface truncated exports`

### Task 6: Filtre modèle d’embedding à la requête (0.7)

**Files:**
- Modify: `src/features/vector-backend/builtin-qdrant.js:878-903` (filtre `embeddingModel` dans `queryCollection`)
- Modify: `src/features/vector-backend/builtin-similharity.js:473-485,531-543` (comparaison modèle stocké avant scoring)
- Test: nouveau `tests/embedding-model-mismatch.test.js` (pattern : `tests/embedding-failure.test.js`)

**Interfaces:**
- Consumes: payload `embeddingModel` déjà écrit (`builtin-qdrant.js:708-709`) ; modèle courant des settings (même source que LoreBase `lorebase-vectors-core.js:120-146`).
- Produces: jamais de score calculé entre vecteurs de modèles différents à dimension égale ; mismatches comptés dans le résultat de recherche.

- [x] **Step 1: Failing tests** — (a) Qdrant : lignes du modèle A, modèle courant B (même dimension) → 0 candidate scorée, compteur de mismatch = nombre écarté ; (b) Standard builtin : idem sur le chemin local ; (c) lignes **sans** `embeddingModel` → scorées comme aujourd’hui (compatibilité, décision design §6 n°4).
- [x] **Step 2: Verify RED** — Expected: FAIL (scores absurdes retournés aujourd’hui).
- [x] **Step 3: Implement** — Comparer la **`modelKey` composite (source, modèle)** comme LoreBase (`lorebase-vectors-core.js:117,132-146` ; le payload porte aussi `embeddingSource`, `builtin-qdrant.js:708-709`), pas le seul nom. **Points sans modèle (absent/vide) : scorés** (décision utilisateur 2026-12-12, design §6 n°4 — compatibilité des collections antérieures au champ) ; le filtre/compteur ne visent que les points dont le modèle est présent et différent. Qdrant : **filtre côté client sur les payloads retournés + compteur de mismatch** (un filtre serveur rendrait le compteur impossible sans requête de comptage ; résultats possiblement < topK assumés et documentés). Standard builtin : le registre écrase `entry.model` à chaque insert (`builtin-similharity.js:266-268`) — comparer par enregistrement via ses métadonnées quand présentes, registre en repli, mismatches comptés. Jamais inventer de champ absent.
- [x] **Step 4: Verify GREEN** — nouveau test + `tests/embedding-on-profile.test.js`, `tests/lorebase-*.test.js` concernés Expected: PASS.
- [x] **Step 4bis: Mesure réelle (avant/après)** — **Step 0 : baseline d’abord.** Deux modèles d’embedding **réels** de même dimension disponibles sur ce poste (ex. deux modèles Ollama/transformers locaux) : requête réelle sur vecteurs de l’ancien modèle — **avant** : moyenne des 5 meilleurs scores cosinus consignée (les « scores absurdes » chiffrés) ; **après** : 0 candidat d’un autre modèle + compteur de mismatch. Noms de modèles et chiffres au rapport. Cas sans `embeddingModel` : scorés (compatibilité, design §6 n°4) — le mesurer aussi : collection sans le champ = résultats inchangés avant/après.
- [x] **Step 5: Commit** — `fix: never score vectors from a different embedding model at equal dimension`

### Task 7: Vendoriser jieba classique (0.8a)

**Files:**
- Create: `src/vendor/jieba-classic/` (fichiers du module téléchargés une fois depuis l’URL actuelle de `bm25-scorer.js:36`)
- Modify: `src/features/keyword-search/bm25-scorer.js:36,72-100` (chargement local, même pattern que `jieba_tw` :43-45)
- Test: `tests/bm25-scorer.test.js` (cas mode `jieba` via chargeur injecté/mocké comme les tests jieba_tw existants) + `tests/code-scan.test.js` si le pattern CDN y est scanné

**Interfaces:**
- Consumes: le mécanisme de chargement paresseux + repli Intl existant (`:90,143-165`).
- Produces: aucun import de code distant ; mode `jieba` inchangé fonctionnellement.

- [x] **Step 1: Failing test** — Assertion **statique** : le code du mode `jieba` ne référence aucune URL `http(s)://` et les fichiers vendorisés existent (en node, `ensureJiebaTokenizerLoaded` retourne `false` sans `window` — `bm25-scorer.js:75` — donc pas d’injection de chargeur à inventer).
- [x] **Step 2: Verify RED** — Expected: FAIL (URL CDN présente).
- [x] **Step 3: Implement** — Télécharger depuis l’URL **actuelle** (la branche `gh-pages` a pu changer depuis l’audit : revérifier) ; **inventorier le contenu réellement téléchargé** et vendoriser dans `src/vendor/jieba-classic/` tout ce que le wrapper référence (JS, WASM, dict éventuel, mêmes chemins relatifs) ; sha256 **par fichier** + URLs + tailles au rapport ; brancher le loader local (pattern `jieba_tw`) ; supprimer la constante CDN.
- [x] **Step 4: Verify GREEN** — `npx vitest run tests/bm25-scorer.test.js tests/code-scan.test.js` + `grep -rn "cdn.jsdelivr" src/features/keyword-search/` vide. Expected: PASS.
- [x] **Step 4bis: Mesure réelle** — Chargement réel en navigateur (TauriTavern ou page locale) en mode `jieba` : phrase CJK de test segmentée sans appel réseau (vérifier l’absence de requête CDN dans les logs réseau). TauriTavern indisponible ⇒ écart écrit.
- [x] **Step 5: Commit** — `fix: vendor the classic jieba module instead of importing it from a mutable CDN branch`

### Task 8: Drain des clés legacy custom/electronhub (0.8b)

**Files:**
- Modify: `src/shared/api-keys.js:238-451` (deux champs dans `migrateLegacyApiKeys`)
- Modify: `src/features/vector-backend/builtin-embedding.js:254,279-280` (fin de la lecture prioritaire plaintext)
- Test: `tests/credential-safety.test.js` (étendre) + cas runtime settings hérité

**Interfaces:**
- Consumes: le pattern de migration existant (slot secret, suppression, toast d’échec `:438-448`).
- Produces: `embedding_custom_api_key` et `embedding_electronhub_api_key` absents des settings après migration, valeurs dans les slots secrets.

- [x] **Step 1: Failing tests** — (a) settings hérité avec les deux champs → après migration : champs absents, slots remplis ; (b) échec d’écriture secret → plaintext **supprimé** + toast invitant à re-coller la clé (pattern existant du repo pour tous les champs migrés, `api-keys.js:438-448` — décision utilisateur 2026-12-12, design §6 n°3).
- [x] **Step 2: Verify RED** — Expected: FAIL (champs jamais migrés).
- [x] **Step 3: Implement** — Ajouter les champs à la liste drainée ; retirer la lecture prioritaire settings dans builtin-embedding (le slot secret devient la source, comme les autres providers) ; `hasStoredKey` (garde `builtin-embedding.js:257,260`) devient « présence dans le slot secret » — sinon il resterait toujours faux et le chemin custom+URL deviendrait systématique. La sémantique d’échec est celle du pattern existant (suppression + toast), tranchée par l’utilisateur le 2026-12-12 (design §6 n°3).
- [x] **Step 4: Verify GREEN** — `tests/credential-safety.test.js`, `tests/legacy-key-migration.test.js`, `tests/manual-vllm-key-optional.test.js` Expected: PASS.
- [x] **Step 5: Commit** — `fix: drain legacy custom/electronhub embedding keys into secret slots`

### Task 9: Durcissements données/store (0.9a)

**Files:**
- Modify: `src/features/eventbase/new-chat-auto-sync.js:25`, `collection-metadata.js:223-224,303`, `collection-loader.js:682,924-926` (reset `madeForNewChat`)
- Modify: `src/features/vector-backend/builtin-store.js:75-81,297-331` (cache positif seulement ; `saveSettingsDebounced` sur `global*`)
- Test: `tests/builtin-store*.test.js` / `tests/collection-metadata-defaults.test.js` selon patterns existants

**Interfaces:**
- Consumes: `saveSettingsDebounced` (déjà utilisé par `registerCollection`, `collection-loader.js:150-152`).
- Produces: plus de métadonnée zombie ; registre builtin persisté sans attendre un autre writer ; probe TT qui se re-tente tant qu’absente et ne perd pas le candidat `extension.store` quand `chat()` jette (`builtin-store.js:46-64`).

- [x] **Step 1: Failing tests** — (a) collection créée pour un nouveau chat puis vue réelle/discovered → flag effacé, cleanup possible ensuite ; (b) `globalSet` puis crash simulé (saveSettings mocké) → `saveSettingsDebounced` appelé ; (c) factory `chat()` qui jette mais `api.extension.store` présent → candidat conservé ; (d) premier appel sans API, deuxième avec API → résolution positive (pas de null à vie).
- [x] **Step 2: Verify RED** — Expected: FAIL sur les quatre.
- [x] **Step 1bis (builder-check)** — le test (b) couvre aussi `globalDeleteJson` (`builtin-store.js:319-322`), qui mute sans sauvegarde comme `globalSet`.
- [x] **Step 3: Implement** — Effacer le flag dans la **discovery** (`collection-loader.js:682`) dès que la collection apparaît côté backend, avec sauvegarde (seul setter du repo : `new-chat-auto-sync.js:25` ; getter `isMadeForNewChat`) ; brancher la sauvegarde débouncée sur `globalSet` **et** `globalDeleteJson` ; ne cacher que les résolutions positives et préserver le candidat dans le catch.
- [x] **Step 4: Verify GREEN** — fichiers de test ci-dessus + `tests/collection-lock-cleanup-core.test.js` Expected: PASS.
- [x] **Step 5: Commit** — `fix: persist builtin store globals and stop leaking new-chat collection flags`

### Task 10: Durcissements mineurs purs (0.9b)

**Files:**
- Modify: `src/features/collections/png-export.js:157-207,267-290` (borne de sortie + bornes `parseChunks`)
- Modify: `src/features/vector-backend/standard.js:383`, `src/features/eventbase/eventbase-extractor.js:479,573`, `src/features/llm-provider/llm-provider-call.js:669` (`warn`→`trace`)
- Modify: `src/shared/html-escape.js:29-32`
- Modify: `src/features/diagnostics/production-tests.js:42-60` (snapshot pré-run, sweep limité aux créées)
- Test: `tests/byte-size.test.js`/`png-*` existants + nouveaux cas bornés ; `tests/html-escape*.test.js` s’il existe sinon dans le fichier le plus proche

**Interfaces:**
- Consumes: convention du logger (`src/sillytavern/log.js:9-16` : contenu au niveau `trace` gaté).
- Produces: zTXt décompressée bornée (erreur propre au-delà), aucun dump de contenu en `warn`, attributs échappés pour uid numériques, diagnostics non destructifs pour les collections préexistantes.

- [x] **Step 1: Failing tests** — (a) entrée zTXt minuscule expansant au-delà du plafond → erreur, pas d’allocation sans fin (cas synthétique borné) ; (b) `escapeHtmlAttribute(42)` → `'42'` ; (c) collection `vf_test_x` préexistante au snapshot → intacte après sweep, collection créée pendant le run → purgée ; (d) scan textuel : les trois dumps ne sont plus en `log.warn`.
- [x] **Step 2: Verify RED** — Expected: FAIL.
- [x] **Step 3: Implement** — **Plafond absolu de sortie décompressée : 128 Mo** (l’entrée admise va jusqu’à 400 Mo mais le contenu attendu est du texte d’export ; un plafond « ×ratio » resterait monstrueux sur un zTXt minuscule), erreur propre au-delà ; validations de bornes dans `parseChunks` ; passage en `log.trace` ; `String(value ?? '')` ; snapshot Set avant run. Test du plafond via le point d’entrée exporté `extractDataFromPNG` (`png-export.js:552`) — les deux fonctions incriminées ne sont pas exportées.
- [x] **Step 4: Verify GREEN** — fichiers concernés + `tests/diagnostic-collection-sweep.test.js` Expected: PASS.
- [x] **Step 5: Commit** — `fix: bound PNG decompression, demote content dumps to trace, harden diagnostics sweep`

### Task 11: Confirmations slash commands + timeouts fetch (0.9c)

**Files:**
- Modify: `src/features/slash-commands/slash-commands.js:75-108` (`/vf-search`, `/vf-enable` → `confirmPopup` pattern de `/vf-sync` :111-125)
- Modify: `src/features/collections/collection-loader.js:528,735,763,814`, `src/features/collections/collection-export.js:89`, `src/features/database-browser/chunk-visualizer.js:146,222` (`AbortSignal.timeout`)
- Test: `tests/slash-commands*.test.js` existants étendus

**Interfaces:**
- Consumes: `confirmPopup` du host (Cancel/Deny par défaut, pattern existant) ; valeur de timeout alignée sur les chemins builtin (60 s).
- Produces: aucune commande coûteuse ou basculante sans confirmation explicite ; aucun fetch collection sans borne.

- [x] **Step 1: Failing tests** — (a) `/vf-enable off` avec confirmation refusée → master switch inchangé ; (b) `/vf-search` refusée → zéro appel modèle ; (c) fetch collection sur endpoint pendu (mock) → erreur bornée ≤ timeout configuré.
- [x] **Step 2: Verify RED** — Expected: FAIL.
- [x] **Step 3: Implement** — Confirmation avant action pour les deux commandes (message décrivant le coût/la bascule), **uniquement quand l’état va changer** : `/vf-enable` sans argument = requête de statut (`slash-commands.js:84-88`), jamais de prompt ; refus ⇒ retour `nothingDone(...)` cohérent avec les autres cas du fichier. `signal:` composé via `AbortSignal.any(timeout, signalAppelant)` (pattern existant `builtin-qdrant.js:222-223`, `llm-call-report.js:84-85`), jamais en écrasant un signal fourni.
- [x] **Step 4: Verify GREEN** — `tests/slash-commands*.test.js` + tests collections concernés Expected: PASS.
- [x] **Step 5: Commit** — `fix: confirm costly slash commands and bound collection fetches`

### Task 12: Coercion `validateLLMConfig` (0.10a)

**Files:**
- Modify: `src/features/llm-provider/llm-config-validation.js:20,26,38`
- Test: nouveau cas dans le fichier de test le plus proche (`tests/connection-test.test.js` ou nouveau `tests/llm-config-validation.test.js`)

**Interfaces:**
- Consumes: la probe de l’audit comme spécification du cas rouge — **recréée depuis la note 06 §4 (l. 279-295)** dans le workspace SDD au Step 1 (le fichier `/tmp/opencode/…` initial peut ne plus exister).
- Produces: `validateLLMConfig` retourne `{ok:false, …}` (forme existante) pour toute valeur non-string, ne jette jamais.

- [x] **Step 1: Failing test** — settings avec `chat_model: 42`, `chat_vllm_url: null`, provider objet → résultat `{ok:false}`, aucune exception.
- [x] **Step 2: Verify RED** — Expected: FAIL (`TypeError … toLowerCase/.trim is not a function`).
- [x] **Step 3: Implement** — Coercion défensive locale (`String(value ?? '')` ou helper `textOf` existant dans le fichier) aux trois sites ; aucun autre changement de validation.
- [x] **Step 4: Verify GREEN** — nouveau test + `tests/connection-test.test.js`, `tests/model-http-errors.test.js` Expected: PASS.
- [x] **Step 5: Commit** — `fix: validateLLMConfig returns ok:false instead of throwing on non-string settings`

### Task 13: CI stricte + seuils de couverture (0.10b)

**Files:**
- Create: `.github/workflows/phase0-ci.yml`
- Modify: `tools/sillytavern-folder.mjs` (candidat Linux), `tools/check-host-imports.mjs:27-28`, `tools/check-profile-request-signal.mjs:26-27` (strict si `CI=true`, warn visible sinon)
- Modify: `vitest.config.js` (seuils planchers)
- Test: exécution locale des deux checks en mode strict simulé (`CI=true npm run check:host-imports` sans ST → doit échouer) ; suite vitest avec couverture

**Interfaces:**
- Consumes: mesures de l’audit §5 (couverture globale lines 80,98 / statements 69,97 / branches 62,78 / functions 71,77).
- Produces: CI rouge si un gate hôte est sauté ; seuils `lines: 78, statements: 67, branches: 60, functions: 69` (planchers sous les mesures, à confirmer au run de la tâche et ajuster **uniquement à la baisse justifiée** dans le rapport).

- [x] **Step 1: Failing checks** — (a) `CI=true node tools/check-host-imports.mjs` sans checkout ST → exit ≠ 0 attendu (aujourd’hui exit 0) ; (b) seuil couverture temporairement relevé au-dessus du réel → run en échec (preuve que le seuil est branché).
- [x] **Step 2: Verify RED** — Expected: (a) exit 0 aujourd’hui.
- [x] **Step 3: Implement** — Branche `process.env.CI` dans les deux checks (échec explicite + message actionnable ; warn visible hors CI) ; **ne pas porter le gate amont tel quel** (chez VectFox le vicieux est strict par défaut, ici SKIP exit 0 : constat T0 — notre design strict-CI/warn-local est la décision) ; workflow `.github/workflows/phase0-ci.yml` : checkout du dépôt + **checkout SillyTavern épinglé** (`SillyTavern/SillyTavern` à une ref nommée consignée au rapport) avec **`ST_ROOT` explicite en env du job** (pas de candidat relatif dépendant du cwd dans le finder pour la CI ; le candidat Linux local peut s’ajouter en plus, même style) ; `npm ci` ; le job lance **`npm run test:coverage`** (les seuils ne s’appliquent que si la couverture tourne — `npm test` seul ne les déclencherait jamais) ; seuils vitest ci-dessus. ⚠️ **Interaction T7** : la couverture inclut `src/vendor/**` (`vitest.config.js:59-60`) — mesurer les ratios **après T7** et exécuter la tranche prévue (ajustement à la baisse justifié au rapport, ou exclusion du vendor du calcul des seuils, décision consignée).
- [x] **Step 4: Verify GREEN** — `CI=true` simulé sans ST = échec propre ; suite + couverture locales vertes avec seuils ; chiffres consignés. **Mesure réelle (§2bis)** : push borné de la branche de phase **autorisé par l’utilisateur (2026-12-12, design §6 n°5)** → le job GitHub Actions tourne réellement ; sa sortie (succès/échec, durée, gates non sautés) est la mesure. Jamais de « YAML lu » présenté comme une preuve ; si le job échoue pour une raison d’environnement CI, la correction du YAML fait partie de la tâche.
- [x] **Step 5: Commit** — `ci: run host gates strictly in CI and floor coverage thresholds`

---

### Task 14: Discovery — ne pas élaguer sur 5xx transitoire (0.5, ajouté par décision utilisateur 2026-12-12)

**Files:**
- Modify: `src/features/vector-backend/standard.js:200-202,222-227` (`getSavedHashes` distingue 5xx/réseau de 404)
- Modify: `src/features/collections/collection-loader.js:856-872,927-931` (`probeCollection` : `unreachable:true` sur 5xx ; aucun chemin d’élagage ne consomme `unreachable`)
- Test: fichier le plus proche (`tests/collection-delete-where-discovered.test.js` ou nouveau `tests/collection-discovery-unreachable.test.js`)

**Interfaces:**
- Consumes: sémantique existante `exists`/`unreachable` de `probeCollection` ; garde « zéro collection » (`collection-metadata.js:314-317`) inchangée.
- Produces: un 500 transitoire ne désinscrit ni ne purge jamais une collection vivante ; un 404 réel élague comme aujourd’hui.

- [x] **Step 0: Baseline** — reproduire : hashes en 500 → collection désinscrite + métadonnées/locks purgés (mesure §2bis ci-dessous, sur code actuel).
- [x] **Step 1: Failing tests** — (a) probe en 500 → `unreachable:true`, collection conservée (ni désinscription ni cleanup) ; (b) probe en 404 → `exists:false, unreachable:false`, élagage inchangé ; (c) liste partielle (une collection en 500, les autres saines) → les saines sont traitées normalement, celle en 500 est conservée.
- [x] **Step 2: Verify RED** — Expected: FAIL (a/c) aujourd’hui.
- [x] **Step 3: Implement** — Classer les statuts dans `getSavedHashes` (5xx/réseau ⇒ unreachable ; 404 ⇒ absent) et propager sans perte jusqu’à `probeCollection` ; vérifier qu’aucun consommateur ne traite `unreachable` comme absent (grep des consommateurs de `probeCollection`).
- [x] **Step 4: Verify GREEN** — fichier de test + `tests/collection-metadata-defaults.test.js`, `tests/collection-lock-cleanup-core.test.js` Expected: PASS.
- [x] **Step 4bis: Mesure réelle (avant/après)** — Petit serveur HTTP local jetable renvoyant 500 sur l’endpoint de hashes (devant le backend réel du poste) : **avant** = collection élaguée (baseline Step 0) ; **après** = métadonnées + `chat_lock_index` intacts après discovery. Sorties des deux côtés au rapport.
- [x] **Step 5: Commit** — `fix: never prune a Standard collection on a transient 5xx during discovery`

---

## Exécution et revues (rappel du processus SDD)

Setup (après feu vert) : worktree `feat/audit-phase0-20261212`, baseline vitest verte, workspace SDD + ledger, commit initial des deux docs (`docs(sdd): phase 0 design and plan`). **Provisioning §2bis en étape -1, BLOQUANT** (décision utilisateur 2026-12-12) : commandes exactes au ledger ; tant qu’un environnement requis n’est pas réuni et prouvé, **aucun dispatch** — élément introuvable = arrêt de la phase avec mention explicite, jamais d’invention. **Vérification confidentialité** : `git check-ignore` du workspace SDD prouvé + `git status` sans corpus avant chaque commit. **Toutes les étapes 4bis se lisent en Step 0** (baseline sur HEAD propre avant edit de la tâche) puis re-mesure après. Puis par tâche : brief extrait du plan → implémenteur frais (TDD, rapport écrit) → package de review (`git diff BASE..HEAD`) → reviewer frais (conformité spec + qualité, verdicts séparés) → fix loop bornée si Critical/Important → ligne au ledger. Reviews de tâches **séquentielles** (jamais d’implémenteurs parallèles sur le même arbre). **Ordre exceptionnel** : Task 14 (0.5) s’exécute juste après Task 4, bien qu’écrite en fin de plan. En fin de toutes les tâches : review globale de branche + `npm test` complet frais + rapport de clôture. Aucun merge sans feu vert séparé ; push limité à la branche de phase pour la CI (autorisé, design §6 n°5).
