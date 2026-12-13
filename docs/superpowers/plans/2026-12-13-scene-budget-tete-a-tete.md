# Profil « tête-à-tête » du budget selon la scène — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** dans une scène à deux, la réponse reçoit plus de place pour les souvenirs et favorise ceux qui nomment les deux personnages, surtout les événements de relation.

**Architecture :** le module pur `src/shared/scene-budget-core.js` gagne le profil `dialogue`, sa raison et `pairBoost(event, pair)`. `src/features/eventbase/scene-budget.js` détecte la paire et la range dans le plan (`_sceneBudget.pair`). `eventbase-retrieval.js` ajoute `pairBoost` au score final, comme le bonus d'ancrage.

**Tech Stack :** JavaScript ES modules (extension SillyTavern), vitest + jsdom, eslint, knip, jscpd.

**Spec :** `docs/superpowers/specs/2026-12-13-scene-budget-tete-a-tete-design.md` (complète `2026-12-13-scene-memory-budget-design.md`)

## Global Constraints

- Tout reste derrière `eventbase_scene_budget` ; éteint (pas de `settings._sceneBudget`), aucun score ni budget ne change.
- Détection : les 6 derniers messages du récit (hors `is_system`) ; exactement un nom de locuteur non joueur (sans casse, fusions StoryArc appliquées) et au moins un message du joueur. Joueur = `name` de son dernier message.
- Priorité du profil : `recall` (rappel ou retour) > `place` (nouveau lieu) > `dialogue` (tête-à-tête seul) > `continuity`. Le tête-à-tête compte comme un signal pour le facteur (+0,25 ; seul → ×1,25).
- Parts `dialogue` : `{ eventBase: 0.40, recap: 0.20, pins: 0.15, state: 0.15, lore: 0.10 }`.
- Bonus de tri : `PAIR_BOOST = 0.10` si `characters` nomme les deux ; `RELATION_BOOST = 0.20` si en plus `event_type` ∈ `relationship_change`, `promise_or_oath`, `betrayal`, `revelation`, `dialogue_significant`. Actif dès qu'une paire est détectée, quel que soit le profil retenu.
- Raison affichée : `One-on-one: <joueur> and <autre>`.
- Constante `DIALOGUE_MESSAGES = 6` dans `scene-budget.js`.

## Review Focus

1. **Messages système ou narrateur au milieu du tête-à-tête** : les `is_system` sont ignorés ; un narrateur qui parle compte comme un second locuteur → pas de tête-à-tête. → test Task 2.
2. **Le joueur seul parle (continuer, plusieurs envois)** : aucun locuteur non joueur → pas de paire. → test Task 2.
3. **Événement qui nomme l'autre sous un nom fusionné** (« Mira » / « Mira Vell » fusionnés dans StoryArc) : le bonus s'applique. → test Task 1 (`pairBoost` lit les orthographes) et Task 2 (la paire porte les orthographes).
4. **Budget éteint** : le score d'un événement est identique au score actuel. → test Task 3.
5. **Événement qui ne nomme qu'un des deux** : aucun bonus, même s'il est de type relation. → test Task 1.

---

### Task 1 : profil `dialogue` et bonus de paire (cœur pur)

**Files :**
- Modify : `src/shared/scene-budget-core.js`
- Test : `tests/scene-budget-core.test.js`

**Interfaces :**
- Produces :
  - `sceneProfile(signals)` accepte `signals.pair: {names: [string, string], spellings: [string[], string[]]} | null` ; profil `'dialogue'` quand la paire est le seul signal ; raison `One-on-one: Ray and Mira`.
  - `BLOCK_SHARES.dialogue` (valeurs des Global Constraints).
  - `pairBoost(event, pair): number` — 0, `PAIR_BOOST` ou `RELATION_BOOST`.

- [ ] **Step 1 : tests.**
  - `sceneProfile({ recall: false, returning: [], newPlace: null, pair })` → `{ profile: 'dialogue', factor: 1.25, reasons: ['One-on-one: Ray and Mira'] }` avec `pair = { names: ['Ray', 'Mira'], spellings: [['Ray'], ['Mira', 'Mira Vell']] }`.
  - Avec `newPlace: 'Vell'` et la paire → profil `place`, facteur 1.5, deux raisons (lieu puis tête-à-tête) ; avec `recall: true` et la paire → `recall`.
  - `planCaps(10000, 'dialogue')` = `{ eventBase: 4000, recap: 2000, pins: 1500, state: 1500, lore: 1000 }`.
  - `pairBoost({ characters: ['Ray', 'mira vell'], event_type: 'travel' }, pair) === 0.10` ; même avec `event_type: 'promise_or_oath'` → `0.20` ; `{ characters: ['Mira'], event_type: 'relationship_change' }` → `0` ; `pairBoost(event, null) === 0`.
- [ ] **Step 2 :** `npx vitest run tests/scene-budget-core.test.js` → FAIL.
- [ ] **Step 3 : implémenter** (raison du tête-à-tête ajoutée après celle du lieu).
- [ ] **Step 4 :** → PASS.
- [ ] **Step 5 : commit** — `feat: add the one-on-one scene profile and pair boost`.

### Task 2 : détecter la paire et la ranger dans le plan

**Files :**
- Modify : `src/features/eventbase/scene-budget.js`
- Test : `tests/scene-budget.test.js`

**Interfaces :**
- Consumes : `sceneProfile` avec `pair` (Task 1).
- Produces : `readSceneSignals(...)` renvoie aussi `pair` (même forme que Task 1, `names` = noms gardés après fusion, `spellings` = toutes les orthographes connues + le nom tel qu'écrit dans le chat) ; `planSceneBudget(...)` renvoie `pair` dans le `SceneBudget`.

- [ ] **Step 1 : tests** (avec les aides `chat`, `say`, `recorded` du fichier).
  - 6 derniers messages alternant `Ray` (joueur) et `Mira` → `pair.names` = `['Ray', 'Mira']`.
  - Un message de `Narrator` parmi les 6 → `pair: null` ; un message `is_system` parmi eux n'empêche rien.
  - Seulement des messages du joueur → `pair: null`.
  - Fusion `{ 'Mira': ['Mira Vell'] }` et locuteur `Mira Vell` → `pair.names[1] === 'Mira'`, `pair.spellings[1]` contient `'Mira Vell'`.
  - Sans collection ni index : `pair: null` (le retour sans signal gagne le champ).
  - `planSceneBudget(on, 65536)` dans un tête-à-tête → `profile: 'dialogue'`, `pair.names` renseigné.
- [ ] **Step 2 :** `npx vitest run tests/scene-budget.test.js` → FAIL.
- [ ] **Step 3 : implémenter** `onePair(story, personaNames, merges)` dans `scene-budget.js` ; le tête-à-tête se lit dans le chat seul, donc il est détecté même sans index (mais sans collection en usage, `readSceneSignals` renvoie déjà « aucun signal » : garder ce comportement).
- [ ] **Step 4 :** → PASS.
- [ ] **Step 5 : commit** — `feat: detect a one-on-one scene for the memory budget`.

### Task 3 : bonus de paire dans le tri, docs

**Files :**
- Modify : `src/features/eventbase/eventbase-retrieval.js`, `Doc/features/eventbase.md`, `README.md`
- Test : `tests/rp-replay.test.js` (ou `tests/h0-memory.test.js`, au choix de l'exécutant : celui qui appelle `retrieveEvents` avec des candidats fournis)

**Interfaces :**
- Consumes : `pairBoost` (Task 1), `settings._sceneBudget.pair` (Task 2).

- [ ] **Step 1 : tests.**
  - Deux candidats au même score et même importance, l'un nommant `['Ray', 'Mira']` en `relationship_change`, l'autre `['Ray', 'Bo']` : avec `_sceneBudget.pair` (Ray/Mira), le premier sort en tête et `_pairBoost === 0.2` ; sans `_sceneBudget`, l'ordre et les `_finalScore` sont ceux d'aujourd'hui.
- [ ] **Step 2 :** → FAIL.
- [ ] **Step 3 : implémenter** : dans la boucle `scored` de `retrieveEvents`, ajouter `pairBoost(meta, settings._sceneBudget?.pair ?? null)` au score final des deux chemins (formule serveur et JS), exposé en `_pairBoost` comme `_anchorBoost`. Le mode comparaison (`_jsFinalScore`) n'est pas touché. Docs : une phrase dans l'entrée « Scene-based memory budget » de `Doc/features/eventbase.md` et la ligne du README.
- [ ] **Step 4 :** tests ciblés → PASS, puis `npm test` → tout passe.
- [ ] **Step 5 : commit** — `feat: favor the pair's shared memories in a one-on-one scene`.
