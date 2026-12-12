# 06 — Tests : exécution réelle + gaps

> Audit mené le 2026-12-12 (horloge des runs : 15:11–15:15), workdir `/home/sam/Documents/VectTauri`.
> Aucun code source ni test modifié. Les artefacts générés (`coverage/`, `test-results/`) ont été
> supprimés après lecture ; les journaux bruts des runs sont dans `/tmp/opencode/*.log`
> (`vitest-run.log`, `coverage.log`, `lint.log`, `knip.log`, `knip-prod.log`, `dup.log`,
> `imports.log`, `profile-signal.log`, `playwright-list.log`, `playwright-run.log`,
> `probe-run2.log`). Tous les chiffres ci-dessous viennent de ces sorties réelles.

## 0. Versions constatées (installé, pas seulement `package.json`)

| Outil | Version installée | `package.json` |
|---|---|---|
| node | v24.12.0 | — |
| npm | 11.6.2 | — |
| vitest | 4.1.12 | ^4.1.10 |
| @vitest/coverage-v8 | 4.1.12 | ^4.1.10 |
| eslint | 9.39.5 | ^9.39.5 |
| knip | 6.44.1 | ^6.41.0 |
| jscpd | 5.4.2 | ^5.4.0 |
| dependency-cruiser (`depcruise`) | 18.7.1 | ^18.7.1 |
| @playwright/test | 1.60.0 | ^1.60.0 |
| jsdom | 27.0.1 | ^27.0.1 |

Configuration : `vitest.config.js` — include `tests/**/*.test.js`, environment `node`,
`testTimeout: 10000`, `hookTimeout: 10000`, coverage v8 sur `src/**/*.js`.
Playwright : `playwright.config.js` — `testDir: ./tests`, `testMatch: **/*.spec.js`,
`workers: 1`, `headless: false`, timeout 90 s.

Pipeline `npm test` (`package.json`) :
`eslint . && knip && knip --production && check:duplicates && check:imports
&& check:profile-request-signal && vitest run`. **Attention** : dans cet environnement,
deux des six gates sortent en `SKIP` avec exit 0 (voir §1.5/§1.6) — un `npm test` vert ici
ne prouve donc pas ces deux checks.

## 1. Exécutions réelles, une par une

### 1.1 `npx vitest run` — VERT, 0 échec

```
 Test Files  306 passed | 1 skipped (307)
      Tests  4733 passed | 6 skipped (4739)
   Start at  15:11:55
   Duration  22.49s (transform 20.80s, setup 0ms, import 57.33s, tests 74.62s, environment 18.56s)
```
Exit 0, durée mur ≈ 23 s. **Liste des échecs : aucune** (0 failed).
Les 6 tests sautés sont tous dans `tests/gui-dna-sync.test.js` (fichier entier sauté,
`describe.skipIf(!sourceAvailable)`) : `gui-dna.css` / `palette.css` / `gui-dna-core.js`
× (« is what the sync writes », « holds no mvu-helper class »). Raison : le repo source
`../mvu-helper` à côté de VectTauri n'existe pas sur cette machine
(`tools/sync-gui-dna.mjs` lit `../mvu-helper/src/features/settings-panel/`).

Bruit stderr attendu pendant le run (pas des échecs) : `tests/vector-query-routing.test.js`
logue `[Qdrant timing] hybridQuery FAILED … HTTP 500` et `[HybridSearch] Native hybrid
failed, falling back…` — ce sont les fallbacks testés.

### 1.2 `npm run lint` (`eslint .`) — VERT

Exit 0, aucune sortie d'erreur. (Config `eslint.config.js` : `no-undef` + `no-unused-vars`
stricts, y compris `no-empty` sans catch vide, avec globals navigateur/ST déclarés.)

### 1.3 `knip` puis `knip --production` — VERTS

Exit 0 et sortie vide pour les deux. Rappel du périmètre (`knip.jsonc`) : entry `index.js!`
+ 2 entrées vendor ; `ignore` : `tests/bm25-test.js`, `src/shared/gui-dna/gui-dna-core.js` ;
imports SillyTavern hors-repo ignorés (`ignoreUnresolved`).

### 1.4 `npm run check:duplicates` (jscpd + baseline) — VERT, mais 16 clones préexistants tolérés

Exit 0 :
```
Duplications detection: Found 16 exact clones with 225(0.29%) duplicated lines in 295 (1 formats) files.
```
La gate est `--baseline .jscpd-baseline.json --fail-on-new-clones` : seuls les clones
**nouveaux** font échouer. Détail (`npm run list:duplicates`, même chiffres : 295 fichiers,
225 lignes = 0,29 %, 1421 tokens = 0,36 %) — les plus gros blocs sont internes à
`src/features/collections/png-export.js` (3 clones de 19–22 lignes, auto-similaires),
`qdrant.js` (2 × ~16–20 lignes), `standard.js`, `bm25-scorer.js`, `text-cleaning.js`,
`eventbase-workflow.js`, plus 2 clones inter-fichiers (migrations settings entre elles,
`collection-export.js` ↔ `vector-api.js`).

### 1.5 `npm run check:imports` — VERT, dont un sous-check en SKIP silencieux

Exit 0, trois sous-checks :
- `check:import-graph` (depcruise `index.js`, `.dependency-cruiser.cjs`) :
  `✔ no dependency violations found (345 modules, 1456 dependencies cruised)`
- `check:named-exports` (`tools/check-named-exports.mjs`) :
  `OK: 330 modules, 1466 in-repo imports; every file and name found`, avec **1 note** non
  bloquante : `src/features/settings-panel/settings-panel.js:1726 names from
  ../vecttauri/index.js not checked: the code uses the module in a way they cannot be read from`
  (usage dynamique/namespace non analysable statiquement).
- `check:host-imports` (`tools/check-host-imports.mjs`) :
  `[host-imports] SKIP: no SillyTavern checkout available` — **exit 0 sans rien vérifier**.

Cause vérifiée dans `tools/sillytavern-folder.mjs` : les dossiers candidats sont codés en
dur (`H:\Apps\SillyTavern-Launcher\SillyTavern`, `C:\Derek\Github\Dev\misc\SillyTavern`,
`/Users/goten/Github/Dev/SillyTavern`) ou `ST_ROOT`. Aucun chemin Linux par défaut, et aucun
checkout SillyTavern n'existe sur cette machine (`ST_ROOT` vide, `find` sans résultat).
Le check est appelé avec `{ optional: true }` : sans ST, il loggue SKIP et `process.exit(0)`.
C'est un trou de portabilité de la gate : sur Linux, elle ne tourne jamais sauf si on passe
explicitement `ST_ROOT=...`.

### 1.6 `npm run check:profile-request-signal` — VERT en SKIP

Exit 0 : `[profile-request-signal] SKIP: no SillyTavern checkout available` (même finder,
même mode optionnel). Ce check (le signal `custom.signal` doit arriver tel quel jusqu'au
`fetch` dans `st-context.js` / `shared.js` / `custom-request.js` de SillyTavern) n'a donc
**pas été exercé du tout** ici.

### 1.7 Playwright (`npx playwright test --list`, puis 1 test réel borné)

`--list` : exit 0, **17 tests dans 1 fichier** (`tests/Eventbase-test.spec.js`,
TEST 000, 002, 003, 004, 006, 007, 008, 009, 012, 013, 014, 015, 016, 017, 019, 023, 024),
avec `[setup] baseURL overridden → http://localhost:8000` (le spec force
`TEST_TARGET_URL = 'http://localhost:8000'`, qui écrase le `baseURL` de la config,
`http://100.102.50.77:7598`).

Exécution réelle d'un test (`--grep "TEST 000"`, timeout 40 s) : **échec immédiat** —
```
Error: browserType.launch: Executable doesn't exist at
/home/sam/.cache/ms-playwright/chromium-1223/chrome-linux64/chrome
Please run: npx playwright install
1 failed
```
Constat concordant : aucun navigateur Playwright installé (`~/.cache/ms-playwright`
absent), aucun SillyTavern joignable (`curl localhost:8000` et `curl 100.102.50.77:7598`
→ code 000). **L'E2E n'est pas exécutable sur cette machine en l'état** : il faudrait
`npx playwright install`, un SillyTavern déployé servant VectFox, un login
(`.playwright-auth.json` ou manuel — le spec demande d'ouvrir le chat avec les collections
verrouillées), le tout en mode `headed` (`headless: false`).

## 2. Couverture (`npx vitest run --coverage`) — faisable, ~25 s

Même résultat de tests qu'en §1.1 (306 fichiers passés / 1 sauté, 4733 passés / 6 sautés),
durée vitest 24,84 s. Rapport v8 :

```
All files   Stmts 69.97%  Branch 62.78%  Funcs 71.77%  Lines 80.98%
Statements : 69.97% (22342/31930)   Branches : 62.78% (15384/24504)
Functions  : 71.77% (4852/6760)     Lines    : 80.98% (19024/23491)
```

Le `% Functions` global est plombé par le vendor (hors périmètre réel) : en excluant
`src/vendor/` (recalculé depuis `coverage/lcov.info`), ligne = **82,27 % (19021/23121)**,
fonctions = **88,95 % (4852/5455)**, sur 328 fichiers. À titre de comparaison,
`src/vendor/force-graph-1.52.0.min.js` affiche 0/1265 fonctions et `jieba_rs_wasm.js` 0 %.

### Couverture lignes par dossier (`src/`, hors vendor, recalcul lcov)

| Dossier | Lignes | Fonctions |
|---|---|---|
| src/index.js | 68,1 % (96/141) | 23,1 % (3/13) |
| src/app | 88,9 % (169/190) | 78,0 % (32/41) |
| features/settings-panel | **55,2 % (1232/2232)** | 68,7 % |
| features/collections | 65,1 % (859/1320) | 75,3 % |
| features/database-browser | 65,3 % (980/1500) | 73,2 % |
| features/keyword-search | 69,9 % (325/465) | 72,1 % |
| features/diagnostics | 70,7 % (557/788) | 83,3 % |
| features/eventbase | 84,3 % (4520/5360) | 89,4 % |
| features/vector-backend | 84,6 % (3119/3686) | 92,5 % |
| features/vecttauri | 89,7 % (314/350) | 93,3 % |
| features/text-cleaning | 90,3 % (270/299) | 96,0 % |
| src/shared | 93,2 % (1350/1448) | 95,1 % |
| src/sillytavern | 94,1 % (318/338) | 95,2 % |
| features/llm-provider | 96,3 % (366/380) | 100 % |
| features/embedding | 97,5 % (153/157) | 91,7 % |
| features/lorebase | 98,1 % (2742/2796) | 98,6 % |
| features/entity-lore | 98,3 % (852/867) | 99,7 % |
| features/reply-lore | 98,5 % (64/65) | 100 % |
| features/public-api | 99,4 % (664/668) | 99,5 % |
| features/slash-commands | 100 % (71/71) | 100 % |

### Fichiers à 0 % (hors vendor) — le vrai angle mort

| Fichier | Lignes | Fonctions |
|---|---|---|
| `src/features/settings-panel/settings-panel.js` | **0/962** | **0/146** |
| `src/features/eventbase/story-arc-web.js` | 0/390 | 0/76 |
| `src/features/database-browser/size-inspector.js` | 0/83 | 0/19 |
| `src/features/diagnostics/configuration-checks.js` | 0/32 | 0/5 |
| `src/features/lorebase/lorebase-vector-size.js` | 0/13 | 0/3 |
| `src/features/collections/retired-content-collections.js` | 0/13 | 0/2 |
| `src/shared/pick-files.js` | 0/8 | 0/4 |
| `src/features/diagnostics/query-tester.js` | 0/4 | 0/1 |
| `src/features/text-cleaning/index.js` | 0/2 | 0/1 |
| `src/features/settings-panel/drawer-launcher-markup.js` | 0/1 | 0/1 |
| `src/sillytavern/vecttauri-popup.js` | 0/1 | 0/1 |

Presque à 0 % : `png-export.js` 1,1 % lignes (3/274, 0/28 fonctions),
`builtin-transport.js` 12,5 % (2/16), `diagnostics/production-tests.js` 17,1 % (20/117),
`llm-config-validation.js` 29,4 % (5/17).

**Architecture « core/glue » constatée** : presque tous les `*-core.js` sont à ~100 %
lignes (lobé : 45 fichiers `tests/*-core.test.js`, et chaque `-core` couvert à 97–100 %).
Le déficit est concentré dans le **glue** non-`-core` : `settings-panel.js` (le câblage du
panneau, jamais chargé par vitest — compensé seulement par eslint/knip/depcruise pour les
noms, et par TEST 000 E2E pour le chargement, inaccessible ici), `story-arc-web.js`
(la logique est dans `story-arc-web-core.js` à 100 %, le rendu web ne l'est pas),
`database-browser.js` 50,8 % lignes (395/777).

## 3. Gaps ciblés

### Modules critiques

- **Retrieval** : `eventbase-retrieval.js` 76,5 % lignes (218/285, branches 66,66 %),
  `agentic-retrieval.js` 87,0 % (255/293). Il existe 6 fichiers `tests/*retrieval*`, mais
  des blocs entiers restent non couverts (lcov : lignes 525–567, 686, 701–703… de
  `eventbase-retrieval.js`). Le scoring natif Qdrant vs repli JS n'est vérifié en réel
  qu'en E2E (TEST 003/007), non exécutable ici.
- **Extraction LLM** : `eventbase-extractor.js` 86,8 % lignes (131/151),
  `llm-provider-call.js` 99,5 % (192/193) — **mais** les tests remplacent le réseau
  (`tests/chat-consumers-on-profile.test.js` : « Only the network call is replaced »).
  Le vrai round-trip provider n'existe qu'en E2E (TEST 024 `postChatCompletion`), non
  exécutable ici. `llm-config-validation.js` n'est testé que sur la branche « profil de
  connexion » (`chat-consumers-on-profile.test.js`, 3 assertions) : branches OpenRouter/vLLM/
  provider inconnu de `validateLLMConfig` non exercées unitairement (29,4 %).
- **Backends** : le backend **builtin** est le mieux couvert (`builtin-qdrant.js` 89,9 %
  lignes 842/937, `builtin-similharity.js` 93,7 %, avec reniflard fetch simulant Qdrant).
  En revanche les backends « réels » via plugin/ST sont en dessous :
  `standard.js` 66,3 % (209/315), `qdrant.js` (client plugin) 75,9 % (243/320),
  `backend-registry.js` 57,4 % (101/176 — sélection/routage des backends),
  `tokenizer-lock.js` 66,2 %, `builtin-transport.js` 12,5 %. Le comportement face à un
  vrai serveur Qdrant/ST n'est couvert qu'en E2E, avec `skipIfQdrantUnavailable()`
  (le spec saute proprement si plugin absent, config absente ou Qdrant injoignable —
  donc même « vert » en E2E ne prouverait pas la couverture Qdrant).
- **Migrations** : plutôt bien couvertes unitairement — `src/app` 88,9 % lignes et les
  9 fichiers `settings-migration-*.js` chacun à 100 % lignes (testés par
  `tests/settings-migration-*.test.js`, dont idempotence). Le maillon faible est
  l'orchestration au démarrage : `network-startup.js` 38,2 % lignes (13/34, 1/10 fonctions)
  et `src/index.js` 68,1 % lignes / 23,1 % fonctions. Autrement dit : les transformations
  de settings sont prouvées, leur enchaînement réel au boot ne l'est qu'en E2E.

### Tests « markup only » ?

- 5 fichiers `tests/*-markup.test.js` ; au sens strict (imports `src/` uniquement
  `*-markup.js`), 3 fichiers : `content-vectorizer-markup.test.js`,
  `database-browser-markup.test.js`, et `gui-dna-guards.test.js` (qui, lui, scanne tout
  `src/` : G2 longueurs de hints, G3 styles inline, G4 classes cherchées par sélecteurs,
  G5 couleurs, G12 contraste palette — ce sont des tests statiques précieux, pas du markup
  cosmétique).
- Les 9 `tests/*-page.test.js` ne testent pas que le markup : ils montent les pages avec
  un `$`/store simulé et vérifient le comportement (ex. `action-page.test.js` : bascule
  master switch → `setVectFoxEnabled`, purge, annulations). Reste que la couverture du
  glue de page est partielle (`database-browser.js` 50,8 %, `settings-panel.js` 0 %).

### Flaky / timeouts

- **Aucun flaky observé** : deux runs complets (simple + coverage) donnent exactement les
  mêmes totaux (4733 passés / 6 sautés / 0 échec) et les mêmes temps sur les tests lents.
- **Tests lents déterministes** (run simple) : 7 tests > 1 s, 11 > 500 ms. Trois tests de
  `builtin-qdrant.test.js` durent **7020–7027 ms** sur les deux runs (payload indexes
  refusés / sans réponse / erreur serveur), un test `h0-memory` 3005 ms, deux tests
  `vector-query-routing` 1002 ms chacun (retry embedding 1000 ms réel). Le timeout vitest
  est de 10 s (`testTimeout`) : les tests à ~7 s n'ont que ~3 s de marge sur machine/CI
  chargée — risque de timeout, d'autant qu'ils utilisent `vi.useFakeTimers()` +
  `runAllTimersAsync()` tout en prenant ~7 s mur, ce qui est compatible (hypothèse, non
  prouvée) avec le backoff réel 1 s + 2 s + 4 s de `builtin-qdrant.js:267,286`
  (`setTimeout(Math.min(1000 * 2 ** attempt, 10_000))`) non entièrement simulé.
- Aucun `describe.skip`/`it.skip` codé en dur dans les unitaires (grep : seul
  `skipIf` présent est `tests/gui-dna-sync.test.js:11`) ; les 6 skips viennent de
  l'environnement (repo `mvu-helper` absent).

### E2E Playwright réellement exécutables ici ?

**Non** (voir §1.7) : pas de navigateur installé, pas de SillyTavern (`localhost:8000`
ni l'IP codée en dur dans la config ne répondent), mode `headed` imposé, login/chat
manuel requis par le header du spec, tests s'auto-sautant si Qdrant/plugin indisponibles.
`--list` fonctionne (17 tests), c'est tout ce qui est vérifiable dans cet environnement.

## 4. Mini-scénario de bug reproduit (test jetable hors `tests/`)

**Cible suspecte** : `validateLLMConfig` (`src/features/llm-provider/llm-config-validation.js`),
couverture 29,4 %. Sa fonction est de *rapporter* une mauvaise config en
`{ ok: false, reason }`. Or elle fait `.toLowerCase()` / `.trim()` directement sur les
valeurs de settings, sans coercion en string : un settings non-string (corrompu, migré,
édité à la main dans `settings.json` — l'UI, elle, écrit toujours des strings,
`settings-panel.js:557`) la fait **planter en TypeError** au lieu de retourner une raison.

**Probe** : `/tmp/opencode/probe-validate.test.js` (+ config jetable
`/tmp/opencode/vitest.probe.config.mjs`, root `/tmp/opencode`), qui mocke uniquement
`api-keys.js` et `llm-provider-call.js` par chemins absolus et importe le vrai module
(+ le vrai `constants.js`, pur). Aucun fichier du repo touché. Commande :
`npx vitest run --config /tmp/opencode/vitest.probe.config.mjs` → **3 tests, 3 échecs** :

```
provider numerique -> raison Unknown provider, pas de crash
TypeError: ((intermediate value) || "openrouter").toLowerCase is not a function
 ❯ validateLLMConfig …/llm-config-validation.js:20:64
modele numerique -> raison model not set, pas de crash
TypeError: ((intermediate value) || "").trim is not a function
 ❯ validateLLMConfig …/llm-config-validation.js:26:48
vllm url numerique -> pas de crash
TypeError: ((intermediate value) || "").trim is not a function
 ❯ validateLLMConfig …/llm-config-validation.js:38:53
Test Files 1 failed (1)   Tests 3 failed (3)   Duration 120ms
```

**Sévérité : faible** (déclencheur = settings corrompus/non-string, pas atteignable via
l'UI normale), mais réel et cohérent : le même motif non défensif existe ailleurs —
`eventbase-extractor.js:216,276,297,312,451`, `story-state.js:272,280`,
`eventbase-read-again.js:118` — alors que `llm-provider/inherited-connection.js:36`
utilise déjà un helper défensif `textOf(...)`. Correction attendue (hors périmètre de cet
audit) : coercer via `String(value ?? '')` / `textOf` avant `.toLowerCase()`/`.trim()`.

## 5. Synthèse — où sont les vrais trous

1. **Deux gates `npm test` sont des no-op silencieux sur Linux** (`host-imports`,
   `profile-request-signal`) faute de chemin Linux dans
   `tools/sillytavern-folder.mjs` : un vert ici ne prouve ni les imports hôte ni la
   propagation du signal. Idem pour les 6 tests `gui-dna-sync` sans repo voisin.
2. **Le glue UI n'est pas chargé par vitest** : `settings-panel.js` 0/962 lignes,
   `database-browser.js` 50,8 %, `story-arc-web.js` 0/390 (la logique `-core` est à
   ~100 % — le risque est dans le câblage, pas l'algo).
3. **Backends « plugin/ST » sous-couverts** vs builtin très testé en mock :
   `backend-registry.js` 57,4 %, `standard.js` 66,3 %, `qdrant.js` 75,9 %.
4. **Retrieval/extraction LLM** : gros effort unitaire sur mocks ; le réel (provider,
   Qdrant) n'est couvert que par l'E2E Playwright, **inexécutable ici** (ni navigateur,
   ni ST) et auto-skipant sans Qdrant — son « vert » éventuel ne prouverait presque rien.
5. **3 tests ~7 s** (timeout 10 s) déterministes : marge CI fragile, backoff apparemment
   réel malgré les fake timers.
6. **Bug reproduit** : `validateLLMConfig` plante en TypeError sur settings non-string
   (§4) au lieu de retourner `{ok:false}` — motif répété dans l'extracteur.

Points forts mesurés : 4733 tests verts sans flaky sur 2 runs, migrations settings à
100 % lignes, `-core` quasi exhaustifs, lint/knip/depcruise/named-exports/duplicates verts,
couverture lignes hors-vendor 82,27 %.

*Nettoyage fait après audit : `coverage/` et `test-results/` supprimés ; `git status`
ne montre en non-suivi que `.agents/plugins/rtk/*` (préexistant, autre session) et le
dossier de notes d'audit. Rien n'a été committé.*
