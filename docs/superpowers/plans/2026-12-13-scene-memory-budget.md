# Budget mémoire selon la scène — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** la place donnée à la mémoire suit la place réellement libre et le besoin de passé de la scène (lot A), puis se répartit entre les blocs mémoire selon le profil de scène (lot B).

**Architecture :** un module pur `src/shared/scene-budget-core.js` calcule base, profil, facteur, parts et limites. Une couche `src/features/eventbase/scene-budget.js` lit le chat, les index et le rapport de contexte et produit un plan. L'intercepteur (`src/index.js`) passe aux étapes de la réponse une **copie** des réglages portant `_sceneBudget` ; chaque bloc lit son plafond dans `_sceneBudget.caps`.

**Tech Stack :** JavaScript ES modules (extension SillyTavern), vitest + jsdom, eslint, knip, jscpd.

**Spec :** `docs/superpowers/specs/2026-12-13-scene-memory-budget-design.md`

## Global Constraints

- Les deux interrupteurs sont désactivés par défaut : `eventbase_scene_budget: false`, `eventbase_block_allocation: false`. Éteints, aucun calcul ne tourne et les chemins actuels sont inchangés.
- Estimation : 3 octets UTF-8 par token, partout (comme `context-report.js` et `eventbase-memory-block.js`).
- Constantes nommées dans `scene-budget-core.js`, non exposées dans l'UI : `SHARE_OF_CONTEXT = 0.15`, `SHARE_OF_FREE = 0.40`, `SIGNAL_STEP = 0.25`, `CONTINUITY_FACTOR = 0.6`, `FACTOR_MIN = 0.5`, `FACTOR_MAX = 1.5`, `STRONG_RELEVANCE = 0.75`, `ABSENCE_MESSAGES = 20`, `RECENT_MESSAGES = 2`, `ADAPTIVE_MAX_TOKENS = 3500`, `ADAPTIVE_SHARE = 0.08`.
- Parts par profil (octets du budget mémoire) :
  - `recall` : `{ eventBase: 0.45, recap: 0.10, pins: 0.15, state: 0.10, lore: 0.20 }`
  - `continuity` : `{ eventBase: 0.20, recap: 0.35, pins: 0.15, state: 0.15, lore: 0.15 }`
  - `place` : `{ eventBase: 0.30, recap: 0.15, pins: 0.10, state: 0.10, lore: 0.35 }`
- Une part ne fait que plafonner : plafond effectif = `min(réglage utilisateur, part)`. Jamais au-dessus du réglage.
- On retire des éléments entiers (événements, épingles, lignes), jamais un milieu de texte.
- Toute erreur du calcul de plan est journalisée (`log.warn`) et retombe sur `null` (chemin actuel) ; rien ne remonte à l'intercepteur.
- StoryArc (format en chaîne) reste hors de la répartition.

## Review Focus

1. **Rapport d'un autre chat ou d'une génération silencieuse** : la partie fixe ne doit venir que de la dernière réponse du chat ouvert ; sinon base = 15 % du contexte. → test Task 1 (`fixedTokens` renvoie `null` sans total/historique) et Task 4 (pas de rapport après `clearContextReport`).
2. **Partie fixe plus grande que le contexte** (preset énorme, modèle changé) : place libre négative → budget 0, pas un nombre négatif ni `NaN`. → test Task 1.
3. **Chat sans collection EventBase ou index non chargé** : profil `continuity`, aucun signal, aucune exception. → test Task 3.
4. **Personnage dont le nom n'apparaît qu'une fois au tout début du chat** (moins de 20 messages au total) : ne déclenche pas « Retour ». → test Task 3.
5. **Réglages écrits pendant la réponse** : la copie de réglages ne doit jamais être sauvegardée ni écraser les vrais réglages. → audit Task 4 step 1 et test Task 4.

---

## Lot A

### Task 1 : module pur du budget de scène

**Files :**
- Create : `src/shared/scene-budget-core.js`
- Test : `tests/scene-budget-core.test.js`

**Interfaces :**
- Produces :
  - `fixedTokens(report: object|null, { blocksInHistory: boolean }): number|null` — `report.total − report.history − (blocksInHistory ? 0 : somme des report.blocks non nulles)` ; `null` si `total` ou `history` n'est pas un entier ≥ 0.
  - `baseBudgetTokens(contextSize: number, fixed: number|null): number` — `fixed === null ? floor(0.15 × ctx) : max(0, floor(min(0.15 × ctx, 0.40 × (ctx − fixed))))`.
  - `sceneProfile(signals: {recall: boolean, returning: string[], newPlace: string|null}): {profile: 'recall'|'place'|'continuity', factor: number, reasons: string[]}` — facteur `1 + 0.25 × nb signaux` (recall, returning non vide, newPlace non nul), `0.6` si aucun, borné [0,5 ; 1,5]. Profil : recall ou returning → `'recall'`, sinon newPlace → `'place'`, sinon `'continuity'`. `reasons` en anglais court (ex. `Returning: Mira`).
  - `BLOCK_SHARES` (objet gelé des parts ci-dessus).
  - `planCaps(totalBytes: number, profile: string): {eventBase, recap, pins, state, lore}` — octets entiers, `floor(totalBytes × part)`.
  - `retrievalLimits(budget: SceneBudget, topScore: number|null): {sharedBytes: number|null, localBytes: number|null}` — voir step 3.
  - Type `SceneBudget = { contextSize, fixed, baseTokens, factor, profile, reasons, totalBytes, allocate: boolean, caps: object|null }`.

- [ ] **Step 1 : écrire les tests**

```js
import { describe, it, expect } from 'vitest';
import { baseBudgetTokens, fixedTokens, sceneProfile, planCaps, retrievalLimits } from '../src/shared/scene-budget-core.js';

describe('scene budget core', () => {
    it('keeps 15% of a 64k window when the fixed part leaves room', () => {
        expect(baseBudgetTokens(65536, 30000)).toBe(9830);
    });
    it('shrinks to 40% of the free room under a large preset', () => {
        expect(baseBudgetTokens(65536, 50000)).toBe(6214);
    });
    it('falls back to 15% without a measured fixed part', () => {
        expect(baseBudgetTokens(65536, null)).toBe(9830);
    });
    it('never goes negative when the fixed part exceeds the window', () => {
        expect(baseBudgetTokens(8192, 20000)).toBe(0);
    });
    it('measures the fixed part from the host totals', () => {
        const report = { total: 40000, history: 12000, blocks: { eventBase: 2000, recap: 1000, pins: null, state: 0, lore: 500 } };
        expect(fixedTokens(report, { blocksInHistory: false })).toBe(24500);
        expect(fixedTokens(report, { blocksInHistory: true })).toBe(28000);
        expect(fixedTokens({ total: null, history: 1, blocks: {} }, { blocksInHistory: false })).toBeNull();
        expect(fixedTokens(null, { blocksInHistory: false })).toBeNull();
    });
    it('scores the scene', () => {
        expect(sceneProfile({ recall: false, returning: [], newPlace: null })).toMatchObject({ profile: 'continuity', factor: 0.6 });
        expect(sceneProfile({ recall: true, returning: ['Mira'], newPlace: null })).toMatchObject({ profile: 'recall', factor: 1.5 });
        expect(sceneProfile({ recall: false, returning: [], newPlace: 'Vell' })).toMatchObject({ profile: 'place', factor: 1.25 });
        expect(sceneProfile({ recall: true, returning: ['Mira'], newPlace: 'Vell' }).factor).toBe(1.5);
    });
    it('splits the budget by profile', () => {
        expect(planCaps(10000, 'recall')).toEqual({ eventBase: 4500, recap: 1000, pins: 1500, state: 1000, lore: 2000 });
    });
});
```

Ajouter les cas `retrievalLimits` du step 3 dans le même fichier.

- [ ] **Step 2 : lancer et voir échouer** — `npx vitest run tests/scene-budget-core.test.js` → FAIL (module introuvable).

- [ ] **Step 3 : implémenter.** `retrievalLimits` :
  - `budget.allocate` (lot B) : `sharedBytes = budget.totalBytes`, `localBytes = null` (le reste après les autres blocs est calculé par `finalize`).
  - sinon (lot A seul) : `sharedBytes = budget.totalBytes` ; `localBytes = floor(min(3500, 0.08 × contextSize, 0.40 × (contextSize − fixed si connu)) × factor) × 3`.
  - Bonus de pertinence : si `topScore >= 0.75`, ajouter `floor(baseTokens × 3 × 0.25)` à `sharedBytes` et multiplier `localBytes` par `(factor + 0.25) / factor`. Ne pas dépasser `FACTOR_MAX` : si `factor === 1.5`, pas de bonus.
  - Tests : `retrievalLimits({ allocate: false, contextSize: 65536, fixed: null, baseTokens: 9830, factor: 1, totalBytes: 29490 }, 0.5)` → `{ sharedBytes: 29490, localBytes: 10500 }` ; même entrée avec `topScore 0.9` → `sharedBytes 36862`, `localBytes 13125`.

- [ ] **Step 4 : relancer** → PASS.

- [ ] **Step 5 : commit** — `git add src/shared/scene-budget-core.js tests/scene-budget-core.test.js && git commit -m "feat: add the pure scene memory budget core"`.

### Task 2 : lieux connus et fils ouverts dans l'index de sujets

**Files :**
- Modify : `src/features/eventbase/eventbase-subject-index.js`, `src/features/eventbase/eventbase-threads-core.js`
- Test : `tests/eventbase-subject-index.test.js`

**Interfaces :**
- Produces (dans `eventbase-subject-index.js`) :
  - `knownLocationNames(collectionId: string): string[]` — union des `locations` des événements indexés, dédoublonnée sans casse, même cache que `knownCharacterNames`.
  - `latestLocations(collectionId: string, current: (window) => boolean): string[]` — `locations` de l'événement de plus grande `source_window_end` dont la fenêtre passe `current` (réutiliser `newestEvidence`) ; `[]` si aucun.
  - `openThreadLabels(collectionId: string, current: (window) => boolean): string[]` — libellés (texte d'origine) des fils sans clôture enregistrée (`ThreadIndex.closure(...) === Infinity`).
- Ajouter à `CollectionIndex` un champ `places: Map<eventId, {locations: string[], position: number, window: object}>`, alimenté dans `addTo` et vidé dans `forgetFrom`, sur le même cycle que `names`.
- `ThreadIndex` gagne `openLabels(current): string[]` (garder le texte d'origine depuis `labels()`).

- [ ] **Step 1 : tests** dans `tests/eventbase-subject-index.test.js` :
  - `knownLocationNames` renvoie `['Vell', 'Harbor Inn']` pour deux événements (doublon `vell` ignoré) et `[]` après `forgetIndexedEvents(id, null)`.
  - `latestLocations(id, () => true)` renvoie les lieux de l'événement à `source_window_end` 12 plutôt que 8 ; avec `current` qui refuse la fenêtre de 12, renvoie ceux de 8.
  - `openThreadLabels` : un fil ouvert à 5 puis résolu à 9 n'apparaît pas ; un fil ouvert sans clôture apparaît avec sa casse d'origine.
- [ ] **Step 2 :** `npx vitest run tests/eventbase-subject-index.test.js` → FAIL.
- [ ] **Step 3 :** implémenter.
- [ ] **Step 4 :** relancer ce fichier puis `npx vitest run tests/eventbase-*.test.js` → PASS.
- [ ] **Step 5 : commit** — `feat: index known locations and open thread labels`.

### Task 3 : lecture de la scène

**Files :**
- Create : `src/features/eventbase/scene-budget.js`
- Test : `tests/scene-budget.test.js`

**Interfaces :**
- Consumes : Task 1 (`sceneProfile`), Task 2 (`knownLocationNames`, `latestLocations`, `openThreadLabels`), `knownCharacterNames`, `holdsName` (`story-arc-entity-core.js`), `branchCheck` (`eventbase-message-hash.js`), `threadKey` (`eventbase-threads-core.js`).
- Produces : `readSceneSignals({ messages, collectionId, personaNames, merges }): {recall: boolean, returning: string[], newPlace: string|null}`
  - `messages` : `storyMessages()` (objets `{name, mes, is_user, is_system}`).
  - **Rappel** : dernier message `is_user` ; date `AAAA-MM-JJ` unique valide (reprendre la règle de `narrativeDate` de `eventbase-scene-recall.js` — l'exporter de ce fichier plutôt que la dupliquer, sinon jscpd échoue) ou un libellé de `openThreadLabels` contenu tel quel dans `threadKey(message)`.
  - **Retour** : nom connu (fusions résolues, personas exclus) qui apparaît (`holdsName` ou comme `name` d'auteur) dans les 2 derniers messages et dans aucun des 20 précédents ; exige au moins 22 messages non système.
  - **Nouveau lieu** : premier lieu de `knownLocationNames` présent (`holdsName`) dans le dernier message et absent (sans casse) de `latestLocations(collectionId, branchCheck(messages))`.
  - `collectionId` `null` ou index absent → `{ recall: false, returning: [], newPlace: null }`.

- [ ] **Step 1 : tests** (indexer des événements fixtures via `indexCollectionEvents`) :
  - date seule dans le message du joueur → `recall: true` ; deux dates différentes → `false`.
  - libellé d'un fil ouvert cité → `recall: true` ; même libellé mais fil résolu → `false`.
  - Mira nommée au message 30, absente des messages 8 à 27 → `returning: ['Mira']` ; chat de 10 messages → `[]` (Review Focus 4).
  - persona du joueur jamais compté comme retour.
  - dernier message nomme « Harbor Inn », dernier événement à Vell → `newPlace: 'Harbor Inn'` ; nomme Vell → `null`.
  - `collectionId: null` → aucun signal, pas d'exception (Review Focus 3).
- [ ] **Step 2 :** `npx vitest run tests/scene-budget.test.js` → FAIL.
- [ ] **Step 3 :** implémenter.
- [ ] **Step 4 :** relancer → PASS ; `npm run check:duplicates` → OK.
- [ ] **Step 5 : commit** — `feat: read scene signals for the memory budget`.

### Task 4 : brancher le lot A (plan, copie des réglages, recherche, interrupteur)

**Files :**
- Modify : `src/features/eventbase/scene-budget.js`, `src/index.js`, `src/features/eventbase/eventbase-memory-block.js`, `src/features/eventbase/eventbase-workflow.js`, `src/features/settings-panel/chathistory-page-markup.js`, `src/features/settings-panel/settings-panel.js`, `Doc/features/eventbase.md`, `README.md`
- Test : `tests/scene-budget.test.js`, `tests/eventbase-memory-block.test.js` (créer si absent ; sinon le test existant de `formatRetrievedMemories`)

**Interfaces :**
- Consumes : Tasks 1–3, `contextReport()` (`src/shared/context-report.js`), `extension_prompt_types` (`src/sillytavern/prompt-injection.js`).
- Produces :
  - `planSceneBudget(settings, contextSize, { messages, inUse }): SceneBudget|null` dans `scene-budget.js` — `null` si `eventbase_scene_budget !== true`, si `contextSize` n'est pas > 0, ou en cas d'erreur (journalisée). `fixed = fixedTokens(contextReport(), { blocksInHistory: settings.position === extension_prompt_types.IN_CHAT })`. `totalBytes = floor(baseTokens × factor) × 3`. `allocate = settings.eventbase_block_allocation === true` ; `caps = allocate ? planCaps(totalBytes, profile) : null` (lot B les consomme).
  - `withSceneBudget(settings, budget): object` — `budget ? { ...settings, _sceneBudget: budget } : settings`.
  - `formatRetrievedMemories` lit `settings._sceneBudget` : s'il existe, `retrievalLimits(budget, topScore)` remplace les deux limites codées en dur (`localLimit` et `available` avant soustraction de `shared.usedBytes`) ; `topScore = events[0]?._finalScore ?? null`.

- [ ] **Step 1 : audit d'écriture.** `grep -nE "settings(\.[a-z_]+|\[[^]]+\])\s*=[^=]" src/features/eventbase/eventbase-reply.js src/features/eventbase/eventbase-workflow.js src/features/eventbase/summarizer-injection.js src/features/lorebase/lorebase-reply.js src/features/vecttauri/story-state.js src/features/vecttauri/index.js`. Pour chaque écriture trouvée dans le chemin d'une réponse, la faire porter sur `extension_settings.vecttauri` (le vrai objet) au lieu de l'argument, et noter le cas dans le message de commit. Vérifier aussi que `saveSettingsDebounced` n'est jamais appelé avec la copie.
- [ ] **Step 2 : calibrer le seuil de pertinence.** Lire comment `_finalScore` est produit (`eventbase-retrieval.js`, rerank). S'il n'est pas dans [0, 1], appliquer `STRONG_RELEVANCE` au score de similarité brut (`eventSimilarityOf`) et changer la ligne `topScore` en conséquence ; consigner le choix dans le commentaire de `retrievalLimits`.
- [ ] **Step 3 : tests.**
  - `planSceneBudget` renvoie `null` interrupteur éteint ; avec rapport `{ total: 40000, history: 12000, blocks: … }` et 64k, `fixed` = 24500 (hors chat) ; sans rapport (après `clearContextReport()`), `fixed: null` et `baseTokens: 9830` (Review Focus 1).
  - `withSceneBudget(settings, budget)` ne modifie pas `settings` (`expect(settings._sceneBudget).toBeUndefined()`), et `withSceneBudget(settings, null) === settings` (Review Focus 5).
  - `formatRetrievedMemories` avec 10 événements longs, `eventbase_adaptive_budget: true` et `_sceneBudget` de facteur 0,6 garde moins d'événements que le même appel avec facteur 1,5 ; sans `_sceneBudget`, la sortie est identique à aujourd'hui (comparer à un appel sans le champ).
- [ ] **Step 4 :** `npx vitest run tests/scene-budget.test.js tests/eventbase-memory-block.test.js` → FAIL.
- [ ] **Step 5 : implémenter.**
  - `src/index.js` : `eventbase_scene_budget: false` et `eventbase_block_allocation: false` dans `defaultSettings`. Dans `vecttauri_rearrangeChat`, avant `prepareLoreBesideRetrieval` : `const budget = isVectFoxEnabled(settings) && !isQuietPrompt(...) ? planSceneBudget(settings, contextSize, { messages: storyMessages(), inUse: collectionInUse(settings) }) : null; const replySettings = withSceneBudget(settings, budget);` puis passer `replySettings` à `prepareLoreBesideRetrieval` et `runEventBaseReplyStep`. Avec un budget et `allocate` faux, si ni le budget partagé ni l'adaptatif n'est actif, mettre `eventbase_adaptive_budget: true` dans la copie.
  - `eventbase-workflow.js` : `finalizeBudget` vrai aussi quand `settings._sceneBudget` existe et que le budget partagé est actif (déjà le cas via la copie) ; aucun autre changement.
  - Interrupteur `VectFox_eventbase_scene_budget` (« Scene-based memory budget » / « Sizes memory by free room and by what the scene needs from the past. ») dans `chathistory-page-markup.js` après celui du budget adaptatif ; ajouter la clé à la boucle des interrupteurs opt-in de `settings-panel.js`.
  - Docs : une entrée dans `Doc/features/eventbase.md` et la ligne correspondante du README, à côté des budgets partagé et adaptatif.
- [ ] **Step 6 :** relancer les tests ciblés → PASS, puis `npm test` → tout passe (eslint, knip, duplicates, imports, vitest).
- [ ] **Step 7 : commit** — `feat: size EventBase memory by free room and scene profile`.

## Lot B

### Task 5 : plafonds par bloc et interrupteur de répartition

**Files :**
- Modify : `src/shared/scene-budget-core.js`, `src/features/lorebase/lorebase-reply.js`, `src/features/eventbase/summarizer-injection.js`, `src/features/vecttauri/story-state.js`, `src/shared/eventbase-injection-core.js`, `src/features/eventbase/eventbase-reply.js`, `src/index.js`, `src/features/settings-panel/chathistory-page-markup.js`, `src/features/settings-panel/settings-panel.js`, `Doc/features/eventbase.md`, `README.md`
- Test : `tests/scene-budget-core.test.js`, `tests/lorebase-reply.test.js`, `tests/summarizer-injection.test.js`, `tests/story-state.test.js`, `tests/eventbase-core-facts.test.js`, `tests/scene-budget.test.js`

**Interfaces :**
- Consumes : `settings._sceneBudget.caps` (Task 4), octets par bloc.
- Produces :
  - Lore : dans `askForReplyLore`, `const loreBudget = capLoreTokens(loreBudgetOf(settings.lorebase_lore_budget_tokens), settings._sceneBudget)` avec `capLoreTokens(tokens, budget) = budget?.caps ? Math.min(tokens, Math.floor(budget.caps.lore / 3)) : tokens` exporté de `scene-budget-core.js`. Pas de remontée à `LORE_BUDGET_MIN`.
  - Résumé : `maxChars = min(réglage, caps.recap)` dans `buildSummarizerInjection` ; avec plafond, la garantie « le dernier événement passe toujours » reste, sauf si `caps.recap === 0` → texte vide.
  - Story State : `runStoryStateInjection` coupe à `min(cfg.maxChars, caps.state)` par `truncateAtLine`, sans le plancher 300.
  - Core Facts : `formatCoreFactsBlock(events, settings, maxBytes = Infinity)` retire des événements depuis la **fin** de `events` (l'ordre de `fetchCoreFacts`) jusqu'à ce que le texte tienne en `maxBytes` (UTF-8) ; renvoie `{ text: '', includedCount: 0 }` si aucune épingle ne tient. `injectCoreFactsAndStoryState` passe `settings._sceneBudget?.caps?.pins ?? Infinity`.
  - `vecttauri_rearrangeChat` : avec `budget.allocate`, la copie porte `eventbase_shared_budget: true`.

- [ ] **Step 1 : tests.**
  - Lore : `capLoreTokens(6000, { caps: { lore: 1200 } }) === 400` ; `capLoreTokens(6000, null) === 6000` ; dans `lorebase-reply.test.js`, avec `_sceneBudget.caps.lore` faible, moins de picks sont envoyés que sans.
  - Résumé : 15 événements, `summarizer_injection_max_chars: 10000`, `caps.recap: 300` → `count` plus petit, texte ≤ 300 caractères sauf la ligne la plus récente ; `caps.recap: 0` → texte vide.
  - Story State : note de 2000 caractères, `caps.state: 120` → bloc coupé en fin de ligne, contenu ≤ 120 caractères.
  - Core Facts : 5 épingles, `maxBytes` qui en laisse tenir 3 → `includedCount: 3`, les 2 dernières de l'entrée retirées ; `maxBytes: 10` → texte vide.
  - Plan : avec `eventbase_block_allocation: true`, `planSceneBudget(...).caps` égale `planCaps(totalBytes, profile)` ; éteint → `caps: null`.
  - Non-régression : sans `_sceneBudget`, les cinq blocs produisent exactement la sortie actuelle.
- [ ] **Step 2 :** lancer les cinq fichiers → FAIL.
- [ ] **Step 3 : implémenter** les plafonds, puis l'interrupteur `VectFox_eventbase_block_allocation` (« Split memory between blocks » / « Shares the memory budget between events, recap, pins, state and lore by scene. ») après celui du lot A, grisé (`disabled`) tant que `eventbase_scene_budget` est éteint, avec mise à jour au changement du premier. Docs : compléter l'entrée du lot A.
- [ ] **Step 4 :** tests ciblés → PASS, puis `npm test` → tout passe.
- [ ] **Step 5 : commit** — `feat: split the memory budget between blocks by scene profile`.

### Task 6 : Diagnostics — budget de la dernière réponse

**Files :**
- Modify : `src/shared/context-report.js`, `src/index.js`, `src/features/diagnostics/diagnostics-dialog-markup.js`
- Test : `tests/context-report.test.js`, `tests/diagnostics-dialog.test.js`

**Interfaces :**
- Consumes : `SceneBudget` (Task 4), ticket de `startContextReport`.
- Produces :
  - `recordSceneBudget(ticket, budget: SceneBudget|null): void` — n'agit que si `ticket === pending` ; copie `{ profile, reasons, factor, fixed, baseTokens, totalTokens: floor(totalBytes / 3), caps (en tokens, ou null) }` dans `ticket.scene`.
  - `finishContextReport` recopie `ticket.scene ?? null` dans `latest.scene`.
  - `sceneBudgetMarkup(scene): string` dans `diagnostics-dialog-markup.js`, rendu par `contextMarkup` sous la carte « Last reply » quand `report.scene` existe : profil, raisons, facteur (`×1.25`), partie fixe (`unknown` si `null`), budget mémoire, et pour chaque bloc sa part en tokens à côté de ce que `report.blocks` mesure déjà.
  - `vecttauri_rearrangeChat` appelle `recordSceneBudget(ticket, budget)` juste après le calcul du plan.

- [ ] **Step 1 : tests.** `context-report.test.js` : après `startContextReport` + `recordSceneBudget` + `recordMemoryBlocks` + `finishContextReport`, `contextReport().scene` a `profile: 'recall'` et `caps.lore` en tokens ; un ticket périmé n'écrit rien. `diagnostics-dialog.test.js` : `contextMarkup` avec `scene` contient `Returning: Mira` et `×1.25` ; sans `scene`, pas de carte de budget.
- [ ] **Step 2 :** → FAIL.
- [ ] **Step 3 :** implémenter.
- [ ] **Step 4 :** → PASS, puis `npm test` → tout passe.
- [ ] **Step 5 : commit** — `feat: show the scene memory budget in diagnostics`.
