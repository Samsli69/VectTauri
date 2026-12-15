# Qdrant PRODUCTION TESTS scroll / Range index — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Les Diagnostics → PRODUCTION TESTS ne doivent plus échouer sur `POST /collections/vf_test_*/points/scroll` avec `400 Wrong input: No range index for ...`, ni laisser de collections zombies (`PARTIAL DELETION … purge failed`).

**Architecture:** Investigation read-only d'abord (3 subagents parallèles sur des tranches indépendantes, zéro écriture), puis review croisée dans la session principale contre le code réel, puis un seul fix minimal à la cause racine + test de régression. Pas de fix avant la preuve.

**Tech Stack:** VectTauri (JS, SillyTavern/TauriTavern), backend Qdrant, Vitest.

**Spec:** Capture Diagnostics de l'utilisateur (2026-12-15) : `[PROD] Vector Storage` et `[PROD] Plugin Embedding Gen` en échec (scroll 400), purge en échec sur les 2 collections de test, Visualizer vert, `Backend Responsiveness` warning (setup de collection 31.8 s).

## Global Constraints

- Read-only pendant l'investigation : aucun subagent n'édite, ne commit, ne touche Qdrant.
- Fix à la cause racine, un seul changement à la fois, jamais de workaround qui masque l'erreur (ex. catch silencieux).
- Preuve par `file:line` exigée pour chaque affirmation ; hypothèse ou écart = signalé, pas comblé.
- Ne pas toucher aux warnings hors sujet (hedge 34.7 s, clé hôte) dans ce fix.

## Review Focus

- Collection de test supprimée même quand le scroll échoue (pas de zombie) — ou échec de purge explicite et nettoyé au run suivant.
- Vraies collections Qdrant : le même scroll avec Range sans index peut-il aussi échouer en production (compact, purge, delete) ?
- Index payload créé avant le premier scroll, pas après (création asynchrone Qdrant).
- Le fix ne doit pas ralentir la création de collection (31.8 s déjà signalé).
- Standard backend : comportement inchangé.

---

## Symptôme (preuves)

- `[PROD] Vector Storage: Failed to store vector: 400 … Qdrant POST /collections/vf_test_storage_1797353002873/points/scroll failed: 400 Wrong input: No range index for \`order_by\` key: \`change_number\`. Please create one to use \`order_by\`.`
- `[PROD] Plugin Embedding Gen: … même erreur sur vf_test_embed_1797353008129`
- `Diagnostic Collection Sweep: Could not remove: vf_test_embed_1797353008129 (qdrant), vf_test_storage_1797353002873 (qdrant)` — zombies déjà présents dans le Qdrant de l'utilisateur.
- Console : `Failed to purge {}`, `PARTIAL DELETION … may create zombie collection. Errors: Vectors: purge failed` (x2)
- Visualizer : insert/delete/re-vectorization verts sur le même backend Qdrant.

## Task 1: Investigation — tracer le chemin PROD test → scroll → purge

**Files:** lecture seule (`src/**/diagnostics*`, tests prod, backend Qdrant scroll/purge)

- [ ] **Step 1:** Subagent A — localiser le code des tests `[PROD] Vector Storage` / `[PROD] Plugin Embedding Gen` : création de `vf_test_*`, appel store, scroll, purge. Rendre `file:line`, le filtre exact envoyé au scroll (quel champ Range), et l'ordre des opérations.
- [ ] **Step 2:** Subagent B — comparer au chemin Visualizer (vert) et aux vraies collections : où les index payload sont créés, pour quelles collections, avant/après le premier scroll.
- [ ] **Step 3:** Subagent C — backend Qdrant : implémentations scroll/purge/delete, création d'index payload existante, historique git récent sur ces fonctions, tests unitaires existants qui mockent le scroll.
- [ ] **Step 4:** Review principale — recouper A/B/C contre le code réel (grep/read), lister les écarts entre rapports, formuler UNE hypothèse de cause racine.

## Task 1 — résultats intermédiaires (reviewé dans la session principale)

- **C (backend) — vérifié par relecture directe :**
  - Seul scroll avec `order_by` : `byNumber` (`builtin-qdrant.js:1515`), appelé via `highestNumber`/`takeNumbers` — donc insert ET purge (`recordEmptied:1679` avant tout delete, `:1707/:1714`) passent par ce scroll ; une erreur y avorte la purge avant suppression → zombie.
  - `INDEX_CONFIGS` inclut bien `change_number: integer` (`:320`) ; la passe d'index existe à la création (`ensureCollection:503`, nouvelles collections seulement).
  - **Deux failles candidates, aucun départage sans l'état live de Qdrant :**
    1. Passe d'index **sans `?wait=true`** (`diffPayloadIndexes:357,368`, défaut `wait=false`, aucun caller ne passe `wait:true`) → scroll `order_by` dans la foulée du seeding (`takeNumbers:1551-1554`, insert `:709-710`) pendant que l'index est encore en construction.
    2. Refus d'index **avalé** (`:376-379`, log « filters run unindexed ») puis collection marquée checked (`:391`) → jamais retenté dans le process. Or pour `order_by`/Range, Qdrant ne « tourne pas sans index » : il répond 400.
  - Historique : `order_by` et l'index datent du 2026-11-28 ; les commits du 2026-12-10 (`81269863`, `0ece3b18`) ont changé la politique de refus (avalé + marqué checked).
  - Tests existants : le mock Qdrant de `tests/builtin-qdrant.test.js` ne peut pas produire « No range index » (aucune indexation simulée) → angle mort de régression identifié.
- **A (traçage PROD tests) — vérifié par relecture directe :**
  - Chaîne exacte : `production-tests.js:238-254` (storage) / `:310-327` (plugin embedding) → insert builtin → `ensureCollection:680` → `takeNumbers:709-711` **avant** l'écriture des points → `highestNumber:1525` → `byNumber:1515` scroll `order_by: change_number`. Aucun filtre Range dans ce scroll.
  - Purge : `finally` (`production-tests.js:281/:385`) puis sweep (`:88-120`) passent tous deux par `recordEmptied:1679` **avant** le DELETE → même scroll en échec → avortement avant suppression → zombie ; propagation `Failed to purge {}` (`vector-api.js:1121`, retourne `false` sans throw) puis `PARTIAL DELETION` (`collection-loader.js:301,345`).
- **Preuve live (session principale, lecture seule sur le Qdrant local de l'utilisateur) :**
  - Les 2 zombies existent, `status: green`, 0 point, et leur `payload_schema` contient **déjà** `change_number: {data_type: integer}` → l'index n'a pas été définitivement refusé/absent.
  - Le même scroll `order_by: change_number desc` sur `vf_test_storage_1797353002873` répond maintenant `{"points":[],"status":"ok"}` → au moment du run, l'index était **pas encore prêt** (course avec la création sans `?wait=true`), pas absent.
  - Zombies plus anciens aussi présents (`vf_test_*_1797201…`) : le bug se répète à chaque run de diagnostics.
  - **Écart tranché :** l'hypothèse « refus avalé définitif » (C §3.2) est réfutée pour ce run ; reste la course `wait` (C §3.1 / A §5). Le refus avalé reste un risque latent pour d'autres champs, hors preuve ici.
- **B (comparaison Visualizer) — vérifié par relecture directe :**
  - Aucune création d'index payload hors `builtin-qdrant.js` dans `src/` ; `change_number` indexé entier dans `INDEX_CONFIGS:320` et dans la collection interne `vecttauri_changes` (avec `?wait=true`, `:1440`).
  - Visualizer vert expliqué sans contradiction : ses lectures ne font jamais d'`order_by` (`listItemsPage:870`, delete par hash `:1585`), et son insert passe par l'étape sentinel (`:692-703`) entre création des index et seeding — délai qui laisse l'index devenir prêt (ou collection préexistante/multitenancy réglée par `qdrantTarget`). **Le vert du Visualizer ne prouve pas que le chemin insert est sûr** : même seeding `order_by`, timing différent. Le PROD, lui, est déterministe : fetch brut, collection neuve, aucun délai entre PUT des index et scroll.
  - Collections réelles : même course en principe au tout premier insert, masquée par le sentinel + la persistance + le backfill au démarrage.

### Review croisée finale — écarts et accord

- **Accord A+B+C (re-vérifié au code) :** unique scroll `order_by` en `byNumber:1515` ; funnel insert/purge via `takeNumbers` ; index pass sans `wait` (`:357,368`) ; marqué checked (`:391`) ; purge avortée avant DELETE (`recordEmptied:1679`).
- **Écart tranché par la preuve live :** « index refusé puis avalé » (hypothèse C) **réfutée pour ce run** — index présent dans `payload_schema` et scroll identique OK quelques minutes plus tard. Cause : **index pas encore prêt** faute de `?wait=true`. Le refus avalé reste un risque latent (autres champs/futur), pas la cause ici.
- **Écart mineur :** B laisse la raison du vert Visualizer indécidée (multitenancy vs délai sentinel) — sans incidence sur le fix, le PROD échoue déterministiquement dans les deux cas.
- **Hors codebase signalé par B :** si le run avait utilisé le plugin externe plutôt que le shim builtin, le serveur équivalent serait hors repo ; or le format d'erreur correspond au wrap builtin (`:271-274`) et la capture dit « Built-in Transport » → shim confirmé.

### Cause racine (unique, prouvée)

Création de collection neuve (`ensureCollection:499`) → index payload créés **sans attendre** (`/index`, `:368`) → seeding immédiat du compteur par scroll `order_by: change_number` (`takeNumbers:1553` → `byNumber:1515`), `prepareChanges` court-circuité car collection déjà marquée checked (`:391/:1532`) → Qdrant n'a pas encore fini de construire l'index → `400 No range index` (non retenté, les 400 ne retentent pas) → insert en échec ; purge : `recordEmptied` repasse par le même scroll avant le DELETE → échec avant suppression → zombie, sweep incapable de le retirer.

### Task 2 affinée (recommandation de review, go donné et appliquée)

- **Fix proposé (étroit, 2 sites) :** passer `wait: true` à la passe d'index dans `ensureCollection:503` (création neuve) et `prepareChanges:1533` (premier seeding/lecture dans le process) — les deux seuls chemins qui alimentent un `order_by` ou un Range `change_number` dans la foulée. Le backfill de démarrage (`ensurePayloadIndexes:395`) et la migration EventBase (`:2197`) restent sans attente (pas de scroll ordonné immédiat ; éviter de rallonger le démarrage sur grosses collections existantes).
- **Rejetés :** retry/polling sur le scroll (masque la course au lieu de la supprimer), `recordEmptied` tolérant (hors scope ; le fix rend le scroll fiable, le zombie devient purgable), défaut global `wait=true` (risque timeouts de démarrage sur backfill).
- **Test de régression :** dans un mock Qdrant exigeant la présence de l'index (répondre le vrai 400 si `order_by` sur champ non indexé), un insert sur collection neuve + purge doit passer après fix et échouer avant ; asserter le `PUT /index?wait=true` pour `change_number` avant le premier scroll ordonné.
- **Zombies existants chez l'utilisateur :** l'index est maintenant construit (vérifié en live) → un nouveau run Diagnostics doit pouvoir purger `vf_test_storage_1797353002873`, `vf_test_embed_1797353008129` (et les plus anciens `1797201…`) via le sweep, sans action manuelle. La suppression directe n'a pas été faite (lecture seule).

## Task 2: Fix minimal à la cause racine

**Files:** déterminés par Task 1 (un seul endroit), + test de régression

- [x] **Step 1:** Écrire le test qui échoue — fait : mock exigeant l'index prêt, 2 tests (collection neuve / existante) rouges avant fix (`inserted.ok` false), `tests/builtin-qdrant.test.js` describe « payload index readiness ».
- [x] **Step 2:** Implémenter le fix minimal — fait : `wait: true` dans `ensureCollection:503` et `prepareChanges:1533` (`builtin-qdrant.js`, +5/-2 avec commentaires).
- [x] **Step 3:** Test vert + suite ciblée — fait : 2/2 nouveaux tests verts ; périmètre 9 fichiers 248 tests verts ; `npm test` complet vert (344 fichiers passés/1 skip, 5461 tests passés/6 skip, lint+knip+checks inclus).
- [x] **Step 4:** Review finale — diff relu (2 sites, aucun scope creep) ; risque résiduel assumé : backfill de démarrage sans attente (course théorique au tout premier insert juste après un démarrage sur collection sans index), refus d'index avalé inchangé pour les autres champs.

## Horses

- Si la cause est « le scroll de purge utilise un filtre Range sur un champ non indexé » → fix dans le filtre ou indexation du champ, pas dans le test.
- Si la cause est « les collections de test sont créées sans les index que la création normale pose » → fix dans la création de collection de test, partagé avec le chemin normal si possible.
- Le setup 31,8 s et le hedge sont des warnings séparés : hors scope, notés en issue si la review le confirme.
