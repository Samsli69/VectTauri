# Audit VectTauri — Domaine 4 : Sécurité, robustesse, qualité, UX technique

- **Date** : 12 décembre 2026
- **Périmètre** : `/home/sam/Documents/VectTauri` — extension TauriTavern (331 fichiers JS dans `src/` dont vendor, 307 fichiers de test). Lecture seule du code ; aucun code modifié.
- **Méthode** : lecture des modules clés (clés API, shim builtin, Public API, imports/exports, text-cleaning, slash commands, logs, init), greps systématiques (sinks DOM, `fetch`, `innerHTML`, `toastr`, `catch`), métriques (acorn : tailles de fonctions ; `wc -l`), et exécution des gates du repo.
- **Convention** : chaque finding donne `fichier:ligne`, la preuve, une sévérité, l'exploitabilité réaliste, et le statut **CONFIRMÉ** (lu dans le code) ou **SUSPECT** (chaîne plausible mais un maillon dépend de l'hôte, non vérifiable depuis ce repo).

## Gates exécutés pendant l'audit (preuves)

| Gate | Commande | Résultat |
|---|---|---|
| ESLint | `npx eslint .` | ✅ 0 issue |
| Knip (dead code) | `npx knip` + `npx knip --production` | ✅ 0 (silencieux) |
| Dependency cruiser | `npm run check:import-graph` | ✅ « no dependency violations found (345 modules, 1456 dependencies) » |
| Named exports | `npm run check:named-exports` | ✅ 330 modules, 1466 imports ; 1 note (settings-panel:1726 non vérifiable statiquement) |
| Host imports | `npm run check:host-imports` | ⚠️ **SKIP, exit 0** (aucun checkout SillyTavern dans cet environnement) |
| Profile request signal | `npm run check:profile-request-signal` | ⚠️ **SKIP, exit 0** (idem) |
| Duplication | `npm run check:duplicates` | ✅ 16 clones / 225 lignes (0,29 %) tolérés par baseline |
| Tests ciblés sécurité | `npx vitest run` (credential-safety, builtin-credentials, public-api-questions-core, text-cleaning, collection-import-core) | ✅ 5 fichiers, 134 tests |

La suite complète (307 fichiers) et les e2e Playwright n'ont pas été relancées dans cet audit.

## Synthèse des sévérités

| # | Finding | Sévérité | Statut |
|---|---|---|---|
| S1 | Code distant exécuté dans la page (import CDN jieba, branche mutable) | Moyenne (haute si mode `jieba`) | CONFIRMÉ |
| S2 | Copie plaintext des clés API dans le store de la WebView | Moyenne | CONFIRMÉ |
| S3 | Fallback `/api/secrets/find` pour récupérer les clés en clair | Faible–Moyenne | CONFIRMÉ |
| S4 | `embedding_custom_api_key` / `embedding_electronhub_api_key` jamais migrées, lues en priorité en clair | Faible | CONFIRMÉ |
| S5 | Monkey-patch global de `fetch` (transport shim) | Faible–Moyenne | CONFIRMÉ |
| S6 | Public API : lectures sans consentement, `search` coûteux sans owner | Moyenne (modèle de menace multi-extension) | CONFIRMÉ |
| S7 | Consentement aux écritures Public API : `owner` auto-déclaré, falsifiable | Faible–Moyenne | CONFIRMÉ |
| S8 | XSS via `toastr` (messages HTML non échappés) | Faible–Moyenne si toastr rend du HTML | SUSPECT |
| S9 | Échappement fragile des listes de modèles (`$('<div>').text().html()` dans un attribut) | Faible | CONFIRMÉ (échappement) / SUSPECT (exploit) |
| S10 | URLs utilisateur sans allowlist protocole/hôte (SSRF-ish / exfiltration de clé vers un endpoint tiers) | Faible–Moyenne conditionnelle | CONFIRMÉ (absence) / SUSPECT (chaîne d'attaque) |
| S11 | Bombe de décompression PNG (zTXt sans borne de sortie) | Faible | CONFIRMÉ (absence de borne) |
| S12 | ReDoS via patterns text-cleaning importés/manuel, appliqués en synchrone sur le chemin reply | Faible–Moyenne | CONFIRMÉ |
| S13 | Dumps de contenu chat en `log.warn` inconditionnel | Faible | CONFIRMÉ |
| S14 | Slash commands coûteuses sans confirmation (`/vf-search`, `/vf-enable`) | Faible | CONFIRMÉ |
| S15 | Imports : validation inégale selon les formats (collection vs LoreBase/liens) | Faible | CONFIRMÉ |
| Q1 | Fichiers/fonctions géants (`bindSettingsEvents` ~1808 lignes) | Moyenne (maintenabilité) | CONFIRMÉ |
| Q2 | Gates hôte silencieusement sautées (exit 0 sans checkout ST) | Moyenne (processus) | CONFIRMÉ |
| Q3 | Baseline jscpd périmée ; logique de rendu dupliquée | Faible | CONFIRMÉ |
| Q4 | Code mort toléré (knip ignores, providers commentés, defaults orphelins) | Faible | CONFIRMÉ |
| Q5 | Erreurs silencieuses ciblées (store, clés, index Qdrant) | Faible | CONFIRMÉ |
| Q6 | Pas de CI, pas de seuils de couverture, e2e mono-spec avec URL personnelle codée en dur | Faible–Moyenne (processus) | CONFIRMÉ |
| R1 | Init monolithique sans filet : un sous-système qui jette tue l'init entière | Moyenne (robustesse) | CONFIRMÉ (structure) |
| R2 | ~30 `eventSource.on(event_types.X)` non gardés | Faible | CONFIRMÉ |
| R3 | Trois détections TauriTavern incohérentes entre modules | Faible–Moyenne | CONFIRMÉ |
| R4 | Probe du store TT mise en cache à vie + candidat jeté si un autre jette | Faible–Moyenne | CONFIRMÉ |
| R5 | Dépendances APIs ST inégales : probe plugin cachée par session, `getContext()` suppose le global, champ manifest mal orthographié | Faible | CONFIRMÉ |
| R6 | Fetchs sans timeout sur les chemins collections/plugin | Faible | CONFIRMÉ |
| R7 | `escapeHtmlAttribute` rend `''` pour tout non-string (footgun) | Faible | CONFIRMÉ |
| R8 | Sweep diagnostics destructif sur des noms réservés (`vf_test_*`) | Faible | CONFIRMÉ |
| R9 | UX technique : dettes ponctuelles (`/vf-search`, erreurs muettes) | Faible | CONFIRMÉ |

---

# Sécurité

## S1 — Exécution de code distant dans la page : import CDN jieba sur branche mutable — Moyenne (haute si activé), CONFIRMÉ

**Preuve**
- `src/features/keyword-search/bm25-scorer.js:36` : `const JIEBA_WASM_MODULE_URL = 'https://cdn.jsdelivr.net/gh/cxumol/jieba-wasm-html@gh-pages/jieba_rs_wasm.js';`
- `src/features/keyword-search/bm25-scorer.js:79` : `const mod = await import(JIEBA_WASM_MODULE_URL);` — import dynamique de code tiers non épinglé (branche `gh-pages` mutable, pas de hash/SRI possible en import ESM), exécuté dans le contexte page.
- Déclenchement : uniquement si `cjk_tokenizer_mode === 'jieba'` (défaut `'intl'`, `src/features/keyword-search/language-modes.js:32` ; chargement au démarrage `src/index.js:676`).

**Impact / exploitabilité réaliste.** Probabilité faible (compromission du repo amont ou de jsDelivr), impact élevé : le module distant obtient tout ce qu'un script de page peut lire — dont, en chaîne avec S2, les clés copiées dans le store de l'extension, les données de chat, et les APIs TauriTavern exposées à la WebView. Le mode `jieba_tw`, lui, est vendored localement (`bm25-scorer.js:43-45`) : le pattern de correction existe déjà dans le même fichier. **Recommandation** : vendorer le module jieba classique comme le mode TW, ou l'épingler sur un commit précis servi depuis le CDN avec vérification… (un import ESM distant reste du code distant ; le vendoring est la seule vraie correction).

## S2 — Copie plaintext des clés API dans le store accessible à tout JS de la page — Moyenne, CONFIRMÉ

**Preuve**
- `src/features/vector-backend/builtin-credentials.js:56-65` : `rememberBuiltinKey` stocke `{ value: trimmed }` via `storeSetJson(CREDENTIALS_NS, slot, …)` ; `:82-90` relit la valeur en clair.
- `src/features/vector-backend/builtin-store.js:182-193` : `storeSetJson` écrit dans le store global TauriTavern (`api.extension.store`, `:51`) — ou, **si aucun handle n'est résolu, dans l'arbre `extension_settings.vecttauri.builtinStores` persisté en settings** (`:190-192`, voir R4).
- Alimentation : chaque sauvegarde de key box (`src/features/settings-panel/api-key-boxes.js:70`), la clé Jev (`src/features/settings-panel/jev-key-box.js:35`), et la clé Qdrant héritée migrée au démarrage (`src/index.js:665`).
- Le secret est lu par `readLocalCopy` puis envoyé en `Authorization: Bearer` / `api-key` / `x-goog-api-key` depuis la WebView (`builtin-embedding.js:129`, `builtin-decisions.js:42-49`, `builtin-qdrant.js:211`).

**Impact / exploitabilité réaliste.** Le design est assumé et documenté (le shim builtin tourne dans la WebView, TauriTavern masque les clés : `builtin-credentials.js:5-8`, hint UI `core-page-markup.js:55`). Mais le revers est réel : **tout code JS exécuté dans la page** (autre extension, module distant type S1, futur snippet injecté) peut lire `window.__TAURITAVERN__.api.extension.store.getJson({namespace:'__vecttauri_credentials', key:'api_key_openrouter'})` et exfiltrer les clés en clair — ce que le masquage de SillyTavern et le refus 403 de TauriTavern (`builtin-credentials.js:92-94`) cherchent précisément à empêcher pour les clés collées dans les key boxes. Sans code malveillant dans la page, le risque résiduel est l'accès disque au store (chiffrement côté hôte **non vérifiable depuis ce repo** — aucun code de chiffrement côté VectTauri). Exploitabilité à distance : nulle sans S1 ou extension compromise ; sévérité **Moyenne** plutôt qu'élevée pour cette raison.

## S3 — Fallback `/api/secrets/find` pour rapatrier les clés en clair — Faible–Moyenne, CONFIRMÉ

**Preuve** : `src/features/vector-backend/builtin-credentials.js:104-125` (`lookupHostSecret`) POSTe sur `/api/secrets/find` et accepte la valeur si elle ne commence pas par `*` (masque). Un refus 403 met un verrou de session (`hostSecretsForbidden`, `:94,112-115`) — bonne hygiène. Ce chemin n'est actif que si l'hôte autorise l'exposition des clés (`allowKeysExposure`) ; dans ce cas la clé remonte dans la mémoire WebView à chaque résolution (`resolveBuiltinKey`, `:136-145`). Même classe de risque que S2, mais déclenchée par un réglage hôte explicite de l'utilisateur. Le test `tests/credential-safety.test.js:52-58` journalise l'exception (allowlist explicite du shim) — traçabilité exemplaire.

## S4 — Clés « custom / electronhub » en clair dans les settings, jamais migrées, prioritaires — Faible, CONFIRMÉ

**Preuve**
- `src/features/vector-backend/builtin-embedding.js:254,279-280` : pour les sources `custom`/`electronhub`, la clé est d'abord cherchée dans `settings.embedding_custom_api_key` / `embedding_electronhub_api_key` (settings persistés), et seulement ensuite dans le slot secret.
- Aucun writer UI ne définit ces champs (grep : seul le reader et les tests les mentionnent), et `migrateLegacyApiKeys` (`src/shared/api-keys.js:238-451`) ne les draine pas — contrairement à OpenRouter/vLLM/Qdrant/Ollama et aux champs `bananabread_api_key`/`milvus_token`/`milvus_password` supprimés (`:87,407-412`).
- L'invariant testé « no API key is a VectFox setting » (`tests/credential-safety.test.js:60-68`) ne scanne que les **clés par défaut déclarées** dans `defaultSettings`, pas les champs runtime présents dans un `settings.json` hérité.

**Impact.** Un utilisateur dont le `settings.json` contient encore un de ces champs (ancienne version, édition manuelle, backup partagé) garde une clé en clair indéfiniment, utilisée en priorité. Probabilité faible (aucun chemin actuel ne l'écrit), gravité faible. Correction naturelle : ajouter ces deux champs à la migration+drain de `api-keys.js`.

## S5 — Monkey-patch global de `fetch` pour le transport builtin — Faible–Moyenne, CONFIRMÉ

**Preuve** : `src/features/vector-backend/builtin-transport.js:30-37` remplace `globalThis.fetch` (une seule fois, jamais restauré) et intercepte tout appel dont le chemin commence par `/api/plugins/similharity/`, y compris ceux d'autres extensions et du code futur. Installé à l'import du module (`src/features/vector-backend/backend-registry.js:20`, condition `__TAURI_RUNNING__`).

**Conséquences techniques.**
1. Un appelant qui fait `fetch(new Request(url, {method, body}))` sans second argument perd méthode et corps : `pluginPath` extrait le chemin de `input.url` (`builtin-transport.js:16`) mais `builtinFetch(path, init)` reçoit `init === undefined`.
2. Le shim devient le serveur de fait pour tout le namespace plugin : un bug du shim affecte aussi les consommateurs tiers du plugin Similharity dans la même page.
3. Ordre d'installation fragile par rapport au routeur fetch propre de TauriTavern (commentaire `:29` « after TauriTavern's own fetch router » — dépend d'un ordre d'import non garanti par le code).

Aucune exploitation directe (l'interception est limitée au préfixe plugin, le reste passe au fetch hôte lié `:33-36`), d'où Faible–Moyenne. C'est un choix d'architecture pragmatique : il permet de ne pas réécrire des dizaines d'appels, mais c'est le couplage le plus invasif du repo.

## S6 — Public API : lectures sans consentement et `search` coûteux sans owner — Moyenne (multi-extension), CONFIRMÉ

**Preuve**
- L'objet publié (`src/features/public-api/public-api.js:258-267`) expose les lectures directement, sans passer par `writeQuestions` : `listEvents`, `listCollections`, `search`, `listBooks`, `readBook`, `listCharacters`, `getSettingsSnapshot`, `chat.*`.
- `listEvents` peut lire **toute collection nommée**, pas seulement celle du chat ouvert : si `collectionId` est fourni, seul un éventuel `chatId` d'accompagnement est vérifié (`src/features/public-api/public-api-eventbase.js:163-164`). Un autre chat/archive est lisible par qui connaît l'ID.
- `search()` (`public-api-eventbase.js:225-244`) n'exige **ni owner ni consentement** alors qu'il déclenche les appels modèle d'une vraie réponse (routeur StoryArc ou planner Agent Mode — assumé en commentaire `:215-218`). Une extension peut donc brûler du crédit API en boucle par simple appel répété.
- `registerMessageSource` (`public-api.js:145-162`) ne demande aucun consentement : du code tiers s'exécute en synchrone à chaque lecture de message de VectTauri et peut déclarer qu'un message est le résumé d'autres messages (intégrité de l'ordre de l'histoire, pas confidentialité). Les réponses sont bornées (`messageSourceAnswerOf`, `public-api-core.js:295-306` : null ou liste d'objets, promesses rejetées) et les throws sont absorbés avec log unique (`public-api.js:189-206`).

**Modèle de menace honnête.** Toutes les extensions d'une page SillyTavern partagent le même contexte JS et peuvent déjà lire le chat via SillyTavern : la Public API n'ouvre pas une frontière de sécurité hermétique. Le vrai enjeu est **confidentialité des données dérivées** (événements résumés, clés LoreBase, texte injecté) et **coût** (appels modèle sans question). Sévérité **Moyenne** dans un écosystème où l'on installe des extensions tierces variées ; faible si l'on considère toute extension installée comme de confiance totale.

## S7 — Consentement aux écritures : identité déclarative falsifiable — Faible–Moyenne, CONFIRMÉ

**Preuve**
- `writeOwnerOf` (`src/features/public-api/public-api-questions-core.js:43-48`) exige seulement une chaîne non vide : l'`owner` est ce que l'appelant **déclare** être. Aucune liaison avec l'extension appelante réelle (impossible en JS same-page, mais alors le « consentement par extension et par groupe, pour la durée du chargement » (`:181-232`) peut être contourné en déclarant l'`owner` d'une extension déjà autorisée par l'utilisateur).
- `globalThis.VectFox` est remplaçable par n'importe quel script chargé avant (`public-api.js:259` se contente d'un `log.warn`), et l'objet publié est gelé (`Object.freeze`) — ce qui protège l'objet, pas l'identité de l'appelant.

**Mitigations réelles déjà en place (à ne pas casser)** : les écritures passent par `mayWrite` (`public-api-questions-core.js:225-232`) avec question groupée mémorisée par chargement de page seulement (un reload oublie tout) ; les opérations destructives/coûteuses (`deleteEvents`, `deleteSelection`, `writeMissing`, Run/Write Entity-Lore) demandent **à chaque fois** (`mayRunAfterAsking`, `:242-248`) avec résumé des pertes ; les dialogues destructifs s'ouvrent sur Cancel/Deny (`src/sillytavern/popup.js:54-56` + `isDestructive: true` des questions) ; « Suppress all warnings » n'est modifiable que par l'UI propre (`public-api-writes-card`) et ne crée pas d'autorisation permanente (il court-circuite sans enregistrer d'answer, `:227-231` — un Deny déjà donné reste valable). Les validations d'entrée des écritures sont sérieuses (ex. `eventChangesOf` borne les champs et types, `public-api-core.js:558-611` ; unicité uid+titre pour LoreBase).

**Verdict** : le mécanisme est un **garde-fou UX/anti-accident**, pas une frontière de sécurité contre une extension malveillante — ce que la doc du plan semble assumer. Le risque réaliste est la **fatigue de consentement** + l'usurpation d'`owner` entre extensions bienveillantes mais buggées. Sévérité Faible–Moyenne.

## S8 — XSS potentielle via `toastr` (HTML non échappé) — SUSPECT, Faible–Moyenne si confirmé

**Preuve (côté VectTauri)** : 148 appels `toastr.*` dans `src/`, dont beaucoup interpolent des données non fiables sans échappement : messages d'erreur (`toastr.error(\`Import failed: ${error.message}\`)`, `database-browser.js:521` et ~30 occurrences du même motif), noms de collections (`toastr.success(\`Removed … from ${collection.name}\`)`, `database-browser.js:1584`), corps de réponses amont tronqués (`llm-provider-call.js:404` met `errText` dans l'erreur, affichée ensuite en toast).
**Chaîne plausible** : un fichier d'export malveillant porte `collection.name = '<img src=x onerror=…>'` ; l'import le conserve comme nom tapé (`typedNameOfFile`, `collection-import-core.js:36-40` → `collection-export.js:693`) ; un toast ultérieur l'affiche.

**Pourquoi SUSPECT** : tout dépend de l'implémentation de `toastr` dans SillyTavern/TauriTavern (option `escapeHtml`, absente du repo, non vérifiable ici — le checkout hôte est absent, cf. Q2). Si toastr échappe, risque nul ; sinon, XSS stockée via fichier importé + affichage toast. **À vérifier en priorité côté hôte** ; défense en profondeur simple : échapper les interpolations dans les toasts ou forcer `toastr.options.escapeHtml = true` au démarrage.

**Contrepoint confirmé** : les surfaces DOM propres de VectTauri sont plutôt bien défendues — les builders GUI-DNA échappent systématiquement (`src/shared/gui-dna/gui-dna-core.js:60,90,103,247,253,264` ; contrastes « Every value is escaped by the builders » dans les `*-markup.js`), les popups de confirmation construisent du DOM via `createTextNode`/`textContent` (`src/sillytavern/popup.js:13-43`), l'inspecteur de retrieval échappe les résumés d'événements (`retrieval-inspector.js:21,47-52`), et le story web dessine sur canvas (`fillText`, `story-arc-web.js:390`). Aucun sink `innerHTML` brut sur texte de chat/personnage/LLM n'a été trouvé dans l'audit. Il reste deux zones fragiles (S9, et les attributs `data-*` de gui-dna dont le **nom** n'est pas échappé — `gui-dna-core.js:60` — sans impact tant que les clés viennent du code).

## S9 — Échappement des listes de modèles : `$('<div>').text(x).html()` dans un attribut — Faible, CONFIRMÉ/SUSPECT

**Preuve** : `src/features/settings-panel/settings-panel.js:685`, `:2010-2012`, `:2049-2051` construisent `<option value="${$('<div>').text(m.id).html()}">` depuis les listes `/models` de fournisseurs (OpenRouter public, ou endpoint custom de l'utilisateur via le proxy ST `:628-640`). L'astuce jQuery échappe `&< >` mais **pas le guillemet** `"` : un `id` de modèle contenant `"` sort de l'attribut `value`.
**Exploitabilité** : faible — dans un `<option>`, l'injection d'attributs (`selected`, `autofocus`, handlers) a peu de surface, et `<` reste échappé (pas de création de balise). Il faut en outre qu'un fournisseur/endpoint serve un tel `id`. Classé **fragilité d'échappement confirmée, exploitation suspecte**. Correction triviale : utiliser `escapeHtmlAttribute` (déjà importé ailleurs) — et les deux copies dupliquées (jscpd, Q3) doivent être corrigées ensemble.

## S10 — URLs utilisateur : pas d'allowlist protocole/hôte sur les chemins qui envoient une clé — Faible–Moyenne conditionnelle, CONFIRMÉ/SUSPECT

**Preuve**
- Embeddings WebView : `assertValidUrl` ne vérifie que `new URL()` parse (`src/features/vector-backend/builtin-embedding.js:71-77`) — aucun filtre `http:`/`https:`, aucun contrôle d'hôte. La clé « custom » résolue est envoyée en Bearer à l'URL du profil/demande (`:260-263` et `:284`, `fetchAuthorizedOpenAiBatch`).
- Qdrant builtin : `cloudUrl` n'est validé ni comme URL ni par hôte (`builtin-qdrant.js:408-427`) ; l'hôte local est interpolé tel quel dans `http://${host}:${port}` (`:427`) — un `host` de type `127.0.0.1@evil.example` changerait silencieusement la cible. La clé Qdrant part vers cette URL dès l'init (`:436`, en-tête `api-key` `:211`).
- Jev : `decisionsEndpoint` n'accepte que http/https (`builtin-decisions.js:81-83`) — mieux — mais **autorise `http:`** pour un Custom profile : la clé Jev (slot dédié, `preferLocal`) et l'`state` (textes d'entrées lore) partiraient en clair si l'utilisateur configure un profil Jev en HTTP non-local. Pour OpenRouter et Google, les URLs sont fixes en HTTPS (`:84`, `:14-17`).

**Nuances (ne pas survendre)** : ces URLs viennent des réglages/profils de l'utilisateur lui-même ; seul, ce n'est pas du SSRF exploitable par un tiers. La chaîne réaliste est l'**import d'un profil de connexion ou d'un backup de settings fourni par un tiers** (pratique communautaire réelle dans l'écosystème ST) pointant vers un collecteur, qui recevrait alors la clé du provider correspondant. Bons garde-fous déjà présents : `redirect: 'error'` sur tous les envois builtin (`builtin-embedding.js:86`, `builtin-decisions.js:174`, `builtin-qdrant.js:230-233`) empêche la fuite de clé par redirection cross-host, et `assertSendableHeaders` (`builtin-safety.js:62-70`) coupe l'injection CRLF via une clé corrompue. Le profil sans clé stockée envoie un faux `secret_id` (`connection-profiles.js:19-21`) plutôt que la clé active du slot — excellent.

## S11 — Import PNG : décompression sans borne (zip bomb) — Faible, CONFIRMÉ

**Preuve** : `src/features/collections/png-export.js:157` (`decompressDeflateRaw`) accumule les chunks décompressés sans plafond (`while (true)` `:168` et `:207`) ; l'appelant plafonne l'entrée à 400 Mo (`database-browser.js:432-435`, `collection-export.js:813`) mais pas la sortie — un petit zTXt deflate hautement compressible peut expanser à plusieurs Go et tuer l'onglet/WebView. `parseChunks` (`png-export.js:267-290`) ne valide ni les bornes de longueur ni le CRC. **Exploitabilité** : auto-DoS par import délibéré d'un fichier partagé malveillant ; pas de code distant, pas de donnée touchée au-delà de la session. Correction : aborter la lecture quand le total dépasse une borne (ex. la même limite que l'entrée décompressée attendue).

## S12 — Text Cleaning : ReDoS par pattern importé, exécuté en synchrone sur le chemin reply — Faible–Moyenne, CONFIRMÉ

**Preuve**
- Application : `applyPattern` fait `text.replace(new RegExp(...))` en synchrone (`src/features/text-cleaning/text-cleaning.js:426-435`), appelé par `cleanText` (`:441-455`) sur le chemin de génération (`eventbase-reply.js`, `eventbase-workflow.js:1353,1474`, `lorebase-scene.js`…). Aucun timeout n'est possible sur une regex JS bloquante.
- Garde à l'import : longueur ≤ 300 (`:627,647`) + heuristique anti-ReDoS (`:636`, `REDOS_MOTIF_RE`) qui ne reconnaît que les groupes quantifiés `+`/`*` contenant quantificateur ou alternance. Des formes comme `(a+){2,}`, les backreferences ou quantificateurs bornés imbriqués passent l'heuristique.
- Les patterns saisis à la main dans le dialog ne passent **aucune** de ces gardes (seule la compilation est testée, `patternProblem`).
- Le fichier importé est lu en entier sans plafond (`text-cleaning-dialog.js:197` `await file.text()`), contrairement aux imports de collections.

**Exploitabilité** : un preset partagé malveillant (format encouragé par l'export de setups) dont un pattern se grippe sur le texte d'un message fige la WebView à chaque reply — récupération par rechargement, mais perte du contexte non sauvegardé côté page. Risque symétrique assumé pour les patterns maison. Sévérité Faible–Moyenne.

## S13 — Contenu de chat/enrichissements dans les logs `warn` inconditionnels — Faible, CONFIRMÉ

**Preuve**
- `src/features/vector-backend/standard.js:383` : si le corps d'insertion dépasse 500 Ko, dump des 1000 premiers caractères du JSON d'insertion (texte de chunks = contenu de chat) dans un `log.warn` — **toujours actif** (les `warn` ne sont pas gatés, `src/sillytavern/log.js:50`).
- `src/features/eventbase/eventbase-extractor.js:479` et `:573` : « Full raw reply » du LLM en `warn` inconditionnel (réponses modèle résumant le chat).
- `src/features/llm-provider/llm-provider-call.js:669` : corps de réponse brute (500 car.) en `warn` — ce corps passe par `readErrorBody` (rédaction des clés, voir positifs), risque moindre.

**Impact** : fuite vers la console locale uniquement — mais les logs sont précisément ce que les utilisateurs copient dans les issues de support, et le rapport Diagnostics capture les `warn/error` émis pendant un run (`diagnostics-dialog.js:125-140`) et les inclut dans le rapport copiable dans le presse-papiers (`:211-221`, section « CONSOLE ERRORS CAUGHT »). La spec du logger (`log.js:9-16`) réserve le contenu au niveau `trace` gaté : `standard.js:383` viole sa propre convention. Le rapport lui-même est par ailleurs soigné (réglages curés, URLs redactées : `diagnostics-dialog-core.js:146`, `diagnostics-dialog.js:183-209`).

## S14 — Slash commands : coût et bascule sans confirmation — Faible, CONFIRMÉ

**Preuve** : `/vf-search` lance une recherche complète avec appels modèle sans question préalable (`src/features/slash-commands/slash-commands.js:92-108`, aide explicite `:93-97`) ; `/vf-enable on/off/toggle` bascule le master switch sans confirmation (`:75-90`). À l'inverse `/vf-sync` et `/vf-vectorize` confirment avant tout appel payant (`:111-117,120-125` → `content-vectorizer.js:872,943` `confirmPopup` sur Cancel par défaut) — c'est le bon pattern, à aligner.
**Modèle de menace** : les slash commands STscript sont exécutables par les Quick Replies et scripts d'autrui ; un preset partagé peut donc déclencher `/vf-search` en boucle (coût modèle) ou couper VectTauri (`/vf-enable off`) sans que l'utilisateur ait confirmé ces actions-là. Dans le modèle ST, qui installe un STscript de tiers lui fait déjà confiance ; d'où Faible. Les arguments sont bornés proprement (`slash-commands-core.js` : plage de messages validée, `again=` énuméré) et `return=` repasse par le helper ST (`sillytavern/slash-commands.js:85-87`).

## S15 — Imports : validation très inégale selon le format — Faible, CONFIRMÉ

**Le bon élève**. Les fichiers LoreBase et liens StoryArc ont des plans d'import stricts : bornes de taille/clés (`lorebase-files-core.js:27-50`), vecteurs finis et de dimension cohérente (`:54-57`), appariement uid+titre avant écriture (`:92-115`, `public-api-lorebase.js:136-144`), allowlist de champs pour les liens (`story-arc-links-core.js:452-474`). Les vecteurs d'import collection sont aussi validés (finis + même dimension, `collection-export.js:572-591`). Confirmation avant écrasement avec description des pertes (`database-browser.js:474-506`, `collection-import-core.js:86-124`).

**Les trous.**
- `validateImportData` (`collection-export.js:336-411`) ne vérifie guère que version/id/tableau `chunks` ; `importCollection` copie ensuite tels quels `chunk.metadata` (`:640-646`, champs arbitraires stockés au backend), `settings.entityLore` (`:719`, aucune validation de forme), et les listes StoryArc (`:717` via `collection-import-core.js:18-24`, aucun contrôle de type — un `storyEntityMerges` chaîne/tableau est stocké verbatim et lu ensuite par du code qui fait `Object.values(...)`).
- Contrasté avec `eventbaseProgress`, lui filtré champ par champ (`collection-export.js:786-795`) : la discipline existe, elle n'est pas appliquée uniformément.
- Un `chunk.text` non-chaîne fait jeter `c.text.trim()` (`:550`) en dehors du try principal — erreur remontée en toast, import avorté (robustesse, pas sécurité).
- Le parse est plafonné à 400 Mo (`:813,820-826`) mais tout est parsé en une fois sur le thread principal (assumé en commentaire `:809-812`).

**Impact** : corruption/crash auto-infligé par fichier partagé malformé (collection fantôme, listes d'entités cassées qui font échouer des lectures ultérieures) après confirmation explicite de l'utilisateur. Faible.

**Privacy (transversal)** : aucun télémétrie/analytics trouvé (grep négatif), aucun `localStorage` (un seul commentaire dans `builtin-similharity.js:100`), aucun cookie. Les contenus partent uniquement vers les endpoints configurés par l'utilisateur (LLM EventBase/Agent/StoryArc, embedding, Jev, Qdrant Cloud) — c'est la fonction même de l'extension, mais les exports JSON/PNG contiennent textes **et vecteurs complets** par design (`collection-export.js:226-275`), affichés en confirmation avant téléchargement.

---

# Qualité

## Q1 — Fichiers et fonctions géants — Moyenne (maintenabilité), CONFIRMÉ

Mesures (77 189 lignes hors vendor, acorn pour les fonctions) :
- Fichiers : `settings-panel.js` 2136 l., `database-browser.js` 2107 l., `builtin-qdrant.js` 2037 l., `eventbase-workflow.js` 1747 l., `eventbase-store.js` 1563 l. ; 10 fichiers > 1000 lignes, 16 > 800.
- Fonctions : `bindSettingsEvents` **~1808 lignes** (`settings-panel.js:329`), `runEventBaseIngestion` ~1003 l. (`eventbase-workflow.js:241`), `drawStoryWeb` ~506 l. (`story-arc-web.js:91`), `retrieveEvents` ~346 l., l'init de `src/index.js:514` ~274 l.

Le découpage en modules purs/testables est réel ailleurs (dizaines de `*-core.js` sans imports hôte), ce qui rend ces exceptions visibles : le binding du panneau de réglages concentre toute la surface UI dans une closure géante (difficile à tester unitairement, et c'est là que vivent les findings S9/Q5). Risque principal : régressions silencieuses lors des refontes, pas de bug runtime immédiat.

## Q2 — Deux gates hôte sautées en silence (exit 0) — Moyenne (processus), CONFIRMÉ

`tools/check-host-imports.mjs:27-28` et `tools/check-profile-request-signal.mjs:26-27` : sans checkout SillyTavern, ils affichent SKIP et `process.exit(0)`. Conséquence directe observée : les trois imports hôte directs hors façade (`builtin-qdrant.js:991` `utils.js`, `:1847` `secrets.js`, `builtin-similharity.js:1006` `utils.js`) violent la règle « seul `src/sillytavern/` importe l'hôte » (`.dependency-cruiser.cjs:41-47`) sans que la CI locale le signale.
**Recommandation** : en CI, checkout ST obligatoire + échec si SKIP ; en local, au minimum un avertissement visible dans la sortie de `npm test`.

## Q3 — Duplication contenue mais baseline périmée — Faible, CONFIRMÉ

`npm run list:duplicates` : 16 clones, 225 lignes dupliquées (0,29 %). La baseline (`.jscpd-baseline.json`, 19 fingerprints) contient 3 empreintes de plus que de clones actuels : le mécanisme `--fail-on-new-clones` ne peut que tolérer, jamais se resserrer — la baseline devrait être régénérée périodiquement. Point sensible : le clone `settings-panel.js:2006-2014` ↔ `:2045-2053` est exactement le rendu des listes de modèles de S9 (deux copies à corriger ensemble). Autres clones notables : les deux passes de décompression PNG (`png-export.js:87-184`, cf. S11), les deux branches d'import text-cleaning (`text-cleaning.js:689-741`, cf. S12).

## Q4 — Code mort toléré par les gates — Faible, CONFIRMÉ

Knip passe dans les deux modes, mais :
- `knip.jsonc:10` ignore `src/shared/gui-dna/gui-dna-core.js` (348 l., généré/synchronisé — une partie de ses exports n'est pas encore adoptée localement, cf. le commentaire `:9` de ce fichier) et `tests/bm25-test.js`.
- Providers d'embedding commentés en bloc (`src/features/embedding/providers.js:98-117`) alors que leurs champs modèle subsistent dans les défauts (`src/index.js:156-173` : `togetherai_model`, `openai_model`, `cohere_model`, `google_model`, `electronhub_model`) — knip ne voit pas les clés d'objet mortes.
- Le chemin `electronhub`/`embedding_custom_*` du shim (`builtin-embedding.js:252-286`, `shared/embedding-sources.js:5`) n'a aucun writer UI actuel : surface atteignable uniquement via le protocole plugin — à documenter ou retirer (cf. S4).

## Q5 — Gestion d'erreurs silencieuse ciblée — Faible, CONFIRMÉ

La discipline générale est bonne (ESLint `no-empty` avec `allowEmptyCatch: false`, `eslint.config.js:26` ; la plupart des `catch {}` sont commentés « EXPECTED »). Restent des dégradations muettes à impact réel :
- `builtin-store.js:218-219` : toute erreur de lecture du store TT devient « clé absente » — une panne du store se déguise en métadonnées manquantes (ré-embedding/duplication silencieuse).
- `builtin-credentials.js:87-89,122-124` : échecs de lecture de clé convertis en `''` → erreurs « clé non définie » trompeuses en aval.
- `builtin-qdrant.js:388-390` : échec du backfill d'index **sans aucun log** (catch vide commenté) ; `:446-448` version serveur illisible → `null` silencieux, désactive les change numbers.
- `src/app/network-startup.js:152` : `.catch(() => {})` avale l'échec d'import du backfill (l'échec interne, lui, est logué).
- ~80 `void …` fire-and-forget (dont `eventbase-workflow.js:1231` `linkNewStoryEvents` — la fonction attrape en interne, vérifié) : motif assumé, mais la revue doit vérifier chaque site.

## Q6 — Pas de CI, pas de seuils, e2e non reproductible — Faible–Moyenne (processus), CONFIRMÉ

- Aucun dossier `.github/` dans le repo : les gates ci-dessus ne tournent que si un développeur lance `npm test` localement.
- `vitest.config.js:56-61` : couverture v8 configurée sans `thresholds` ; `npm test` (`package.json:8`) ne lance ni couverture ni e2e. 307 fichiers de test unitaires, aucun plancher chiffré.
- Un seul spec Playwright (2898 lignes, `tests/Eventbase-test.spec.js`) avec `baseURL` par défaut codée en dur sur une IP Tailscale personnelle et navigateur non-headless (`playwright.config.js:9-10`) : non rejouable par un tiers ni en CI.
- Les checks hôte (Q2) et le check named-exports (1 note non vérifiable) montrent que la partie « intégration ST réelle » repose aujourd'hui sur les tests manuels du développeur.

## Q7 — État global — Faible, CONFIRMÉ

105 `let` au niveau module répartis dans 48 fichiers : normal pour cette architecture, mais à surveiller :
- `window.VectFox_LastGhost` (`summarizer-injection.js:354`) : écrit à chaque tour, lu par le panneau via `window.VectFox_LastGhost` (`settings-panel.js:1279`) — tout script de page peut l'écraser ; le lecteur vérifie les types (`typeof === 'number'`, `:1280`), impact limité à un readout cosmétique gonflé.
- `globalThis.VectFox` remplaçable (S7) ; `builtin-qdrant.js:39-47` conserve `apiKey` réelle en variable module tant que Qdrant est initialisé (jamais purgée hors échec d'init `438-439`) — acceptable en pratique, à noter pour le modèle de menace S2.
- Le cache de probe plugin (R5) et le cache de store (R4) sont des états de session à invalidation manuelle (hooks de test exportés, non appelés en production).

## Q8 — Couplage : règles dependency-cruiser solides, trois exceptions — Faible, CONFIRMÉ

Points forts : les 11 règles de `.dependency-cruiser.cjs` (pas de cycles, couches `sillytavern < shared < features < app/index`, barrels obligatoires, `public-api` au-dessus sans retour) passent sur 345 modules ; la couche façade `src/sillytavern/` concentre les imports hôte en ré-exports d'une ligne. Exceptions : les trois imports dynamiques directs listés en Q2 contournent la façade (et échappent à la détection quand le check hôte est sauté). Le monkey-patch fetch (S5) est un couplage runtime que le graphe statique ne voit pas.

---

# Robustesse runtime TauriTavern / SillyTavern

## R1 — Init monolithique séquentielle sans filet — Moyenne, CONFIRMÉ (structure)

`src/index.js:514` ouvre un `jQuery(async () => { … })` d'environ 270 lignes sans try/catch englobant : migrations, montage du panneau (`:706`), wand menu, browser, LoreBase, **slash commands** (`:727` — `registerSlashCommands` déstructure les classes du contexte sans garde, `src/sillytavern/slash-commands.js:34`), handlers d'événements, puis seulement à la fin `announcePublicApiReady` (`:784`). Une exception dans un sous-système cosmétique (ex. un hôte sans `SlashCommandParser`) empêche `vectfox_ready`, laisse la Public API en `not-ready` pour toujours et saute les handlers enregistrés après — rejet non rattrapé dans le ready jQuery. Recommandation : isoler chaque étape d'init dans son propre try/catch loggé (le pattern existe déjà pour `migrateLegacyApiKeys`, `:659-664`).

## R2 — Événements ST non gardés — Faible, CONFIRMÉ

~30 sites `eventSource.on(event_types.X, …)` sans garde (ex. `src/index.js:748-781`, `lorebase-reply.js:102-109`, `world-info-activations.js:58`), contre un seul site défensif (`connection-profiles.js:76-84`, qui logue et continue si l'événement n'existe pas). Si un hôte renomme/supprime un événement (variantes TauriTavern, ST future), la fonctionnalité meurt en silence (l'émetteur ST enregistre sous `undefined` sans jeter, d'où pas de crash — pire : pas de signal). Statistique : 18 noms d'événements utilisés, dont les plus exotiques `WORLDINFO_SCAN_DONE`, `WORLDINFO_FORCE_ACTIVATE`, `GENERATE_AFTER_DATA` sont des points de fragilité de version.

## R3 — Trois détections d'environnement TauriTavern incohérentes — Faible–Moyenne, CONFIRMÉ

- `__TAURI_RUNNING__` : clés builtin (`builtin-credentials.js:28-30`) et installation du transport (`backend-registry.js:20`).
- `__TAURITAVERN__.api` : store (`builtin-store.js:49`).
- `__TAURI__.http` **ou** `__TAURITAVERN__.http` : fetch natif Qdrant (`builtin-qdrant.js:138-144`).

Si une version de l'hôte n'expose que certaines de ces formes, les capacités se dégradent de façon incohérente et silencieuse : transport non installé (appels plugin → 404), clés non retenues (échecs d'auth différés), ou repli du store sur l'arbre settings (S2). Un point de détection unique avec capacités (store ? http natif ? secrets ?) éviterait ces combinaisons.

## R4 — Résolution du store TT : cache définitif et candidat perdu — Faible–Moyenne, CONFIRMÉ

Dans `builtin-store.js:46-64`, si `root.chat` est une factory qui jette, le `catch` retourne `null` **en jetant aussi le candidat déjà poussé** `api.extension.store` (`:51-57`). Et `ttStoreOrFallback` (`:75-81`) garde la promesse résolue à `null` pour toute la session : une API pas encore injectée au premier appel (ordre de chargement) bascule définitivement sur le repli settings — avec, pour les credentials, écriture en clair dans `extension_settings` (S2). Le seul reset est le hook de test `resetBuiltinStoreProbe` (`:94-98`). Même motif, moindre gravité : la sonde plugin Similharity cachée par session (`shared/similharity-plugin.js:112-127`, rafraîchie uniquement par Diagnostics).

## R5 — Dépendances aux APIs ST absentes/variantes : fort et faible — CONFIRMÉ

**Bien défendu** : Connection Manager absent → problèmes explicites plutôt que crash (`connection-profiles.js:27-31,76-84` ; échecs classés en amont dans `llm-provider-call.js:431-440`) ; formes de `secret_state` variables tolérées (`api-keys.js:108-121`) ; réponses de modèles aux formes multiples normalisées (`settings-panel.js:654-668`) ; fallbacks BM25 (`Intl.Segmenter`) quand jieba échoue (`bm25-scorer.js:90,143-165`).
**Fragile** : `getContext()` suppose `globalThis.SillyTavern` défini (`connection-profiles.js:14`, `slash-commands.js:10`, `vector-storage.js:10`) — `isConnectionManagerAvailable` déreference ensuite `context.extensionSettings` sans optional chaining au premier niveau (`:28-30`) ; un hôte sans le global lève au lieu de répondre « indisponible » (même classe que R1). Le champ `similharity_minimum_version` du manifest est mal orthographié (`manifest.json:11`) mais lu avec la même orthographe (`similharity-plugin.js:61`) : cohérent en interne, invisible pour tout outillage externe qui attendrait la forme corrigée (cosmétique).

## R6 — Fetchs sans timeout sur les chemins plugin/collections — Faible, CONFIRMÉ

Les chemins builtin sont bornés (Qdrant 60 s `builtin-qdrant.js:25,225-233` ; Jev 30 s `builtin-decisions.js:21,173` ; embeddings LLM via signaux timeoutés). En revanche les appels directs des collections/browser n'ont ni signal ni timeout : `collection-loader.js:528,735,763,814`, `collection-export.js:89`, `chunk-visualizer.js:146,222`. En mode plugin Node (ST desktop), un plugin pendu bloque découverte/export indéfiniment (l'annulation par l'utilisateur n'existe qu'entre batches côté import, `collection-export.js:443-445`). En mode TauriTavern builtin le risque est moindre (shim local), mais `fetchQdrant` peut encore attendre sur un Qdrant distant lent — là, les retries bornent (`builtin-qdrant.js:220-280`).

## R7 — `escapeHtmlAttribute` rend `''` pour les non-strings — Faible, CONFIRMÉ

`src/shared/html-escape.js:29-32` : tout non-string devient `''` silencieusement. Les usages supposent des chaînes (uids de lorebook en `data-lorebase-entry="${escape(row.uid)}"`, `lorebase-selection-markup.js:422-424`) ; un uid numérique venu d'un livre importé produirait des attributs vides et une sélection cassée sans erreur. `escapeHtml` (l'autre fonction) fait `String(value ?? '')` (`:20-21`) : aligner les deux signatures supprimerait le piège.

## R8 — Sweep diagnostics destructif par motif de nom — Faible, CONFIRMÉ

`production-tests.js:42-44` réserve les motifs `/^vf_test_/` et `/^VectFox_diag(_|$)/` et `sweepLeftoverTestCollections` purge les collections correspondantes (`:47-60`). Une vraie collection d'utilisateur nommée `vf_test_…` serait supprimée lors d'un run Diagnostics. Action initiée par l'utilisateur, noms documentés comme réservés — d'où Faible — mais aucun garde-fou « collection préexistante avant le run ».

## R9 — UX technique : points forts et dettes ponctuelles

**Fort** : dialogues destructifs centrés sur Cancel/Deny (S7) ; confirmations décrivant les pertes avant action (imports S15, suppressions) ; mastère switch qui stoppe/relance proprement (`src/index.js:735-745` : pas de travail réseau quand off) ; toasts d'erreur systématiques en complément des logs ; panneau de progression annulable réutilisé (`shared/progress-tracker.js`) plutôt que des spinners ad hoc.
**Dettes** : `/vf-search` et `/vf-enable` sans confirmation (S14) ; échecs de probe cachés rendus en messages utilisateur génériques (Q5) ; la page PublicAPI et ses réponses sont en mémoire de chargement uniquement — un utilisateur qui refuse puis veut revoir doit rouvrir le panneau (comportement assumé et documenté dans le code, `public-api-questions-core.js:166-169`).

---

# Ce qui est déjà bien fait (ne pas régresser)

1. **Hygiène des clés côté SillyTavern** : aucun champ `*_api_key` dans les défauts (testé), migration one-shot qui draine et supprime les champs legacy avec toast si la sauvegarde échoue (`api-keys.js:438-448`), clés jamais affichées (masque ST, placeholders), jamais envoyées en Bearer depuis le client — tout passe par les proxies ST qui lisent le secret côté serveur. L'invariant est **testé en scan textuel** (`tests/credential-safety.test.js`, 8 invariants, allowlists explicites pour le shim builtin).
2. **Rédaction des erreurs** : tout corps de réponse en échec lu via `readErrorBody` avec motifs de clés/vendor (`server-error-text.js:13-31`) ; lint testé (invariant 8 : >30 sites). Les URLs affichées passent par `redactUrl`. Les hints des réponses Qdrant/Jev ne fuient pas le corps brut (`builtin-safety.js:79-84`).
3. **Anti-fuite par redirection** : `redirect: 'error'` + refus de suivre via le fetch natif Tauri avec `maxRedirections: 0` (`builtin-qdrant.js:146-162,230-233`).
4. **Validation des entrées LLM** : schéma EventBase avec coercion/bornes/troncature (`eventbase-schema.js`), allowlists de champs sur les écritures Public API, plans d'import stricts pour LoreBase/liens (S15).
5. **Consentement** : questions groupées par chargement, questions par appel pour le destructif/coûteux, focus sur le refus, file d'attente mono-dialogue (`public-api-questions-core.js:181-293`).
6. **Qualité statique** : depcruise/knip/eslint/jscpd verts et intégrés à `npm test` ; façade hôte mono-couche ; modules purs `*-core.js` largement testés (307 fichiers de tests, probes ciblées vertes pendant cet audit).
7. **Pas de télémétrie**, pas de stockage navigateur opportuniste, `auto_update` assumé côté manifest.

---

# Limites de cet audit / non vérifié

- **Aucun checkout SillyTavern/TauriTavern dans l'environnement** : le comportement réel de `toastr` (S8), le chiffrement au repos du store d'extension TauriTavern (S2), la présence effective des trois formes de détection (R3) et la tolérance de l'émetteur d'événements ST aux noms absents (R2) sont **suspects** faute d'hôte sous la main. Les gates host-imports/profile-signal n'ont pas pu être exécutées en mode réel (Q2).
- Suite vitest complète et e2e non relancées (seuls 5 fichiers ciblés security ont tourné : 134 tests verts).
- Pas de test navigateur réel des sinks DOM : l'absence de XSS dans les builders repose sur la lecture du code des genes (couverture `gui-dna-core.js` lue intégralement) et sur les tests markup existants non relancés en totalité.
- Le modèle de menace multi-extension (S6/S7) suppose des extensions tierces déjà installées dans la même page ; dans ce modèle, SillyTavern elle-même ne fournit aucune isolation JS — les sévérités données sont relatives à ce contexte, pas à une frontière navigateur.
