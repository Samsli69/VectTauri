# EventBase : souvenirs de messages supprimés encore retrouvés — Investigation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Quand l'utilisateur supprime des messages du chat, les événements EventBase correspondants doivent disparaître de la mémoire, pour qu'un renvoi ne retrouve pas les souvenirs du contenu supprimé.

**Architecture:** Investigation read-only d'abord (3 subagents parallèles, zéro écriture), review croisée dans la session principale contre le code réel, puis un seul fix minimal à la cause racine + test de régression. Pas de fix avant la preuve.

**Tech Stack:** VectTauri (JS), TauriTavern/SillyTavern (eventSource), EventBase (extraction par fenêtres), backends Standard/Qdrant, Vitest.

**Spec:** Signalement utilisateur (2026-12-15) : « Quand je supprime des messages la mémoire ne supprime pas ce qui correspond, ce qui fait que quand je renvoie quelque chose il retrouve des mémoires. »

## Global Constraints

- Read-only pendant l'investigation : aucun subagent n'édite, ne commit, ne touche aux collections.
- Preuve par `file:line` exigée ; hypothèse ou écart = signalé, pas comblé.
- Distinguer les modes de suppression : fin de chat (troncature), milieu de chat, swipe/regenerate, édition — le mécanisme existant peut ne couvrir qu'un sous-cas par design.

## Review Focus

- Le renvoi juste après suppression : le retrieval de CETTE réponse-là voit-il encore les anciens événements (ordre autosync vs génération) ?
- Suppression en milieu de chat : les positions/fingerprints des messages suivants permettent-ils encore d'identifier les événements orphelins ?
- AutoSync coupé ou sync manuelle : la purge des événements de messages supprimés tourne-t-elle quand même ?
- Fenêtre partiellement lue / dernier tour en attente de stabilisation au moment de la suppression.
- Nettoyage complet : pins (Core Facts), liens StoryArc, fils ouverts rattachés aux événements supprimés.

---

## État connu (ancrage, à vérifier par les subagents)

- `src/index.js:908-909` : `MESSAGE_DELETED` → `rewindStoryState` + `trigger('MESSAGE_DELETED')` ; `:916` swipeOld → trigger.
- `src/features/eventbase/eventbase-deleted-messages-core.js` : « Messages deleted at the end of a chat leave their events behind », `findEventsOfDeletedMessages(storedEvents, storyHashes)`.
- `src/features/eventbase/eventbase-store.js:660+` : `removeEventsOfDeletedMessages`.
- `src/features/eventbase/eventbase-workflow.js:358-361` : appel seulement si `isAutoSync`, avant la lecture des nouveaux messages.
- `autosync-page-markup.js:182` : l'UI documente l'état « This chat is shorter than what EventBase read ».

## Task 1: Investigation

- [ ] **Step 1:** Subagent A — déclencheurs hôte et ordre des opérations : que fait `trigger('MESSAGE_DELETED'/'MESSAGE_SWIPED')`, quand l'autosync tourne par rapport à la génération/retrieval du message suivant, le renvoi immédiat peut-il encore injecter les anciens événements ?
- [ ] **Step 2:** Subagent B — cœur + store : comment `findEventsOfDeletedMessages` identifie les événements (hashes d'histoire, positions, fenêtres), gardes qui peuvent sauter la purge (isAutoSync, tip, isolation stricte…), couverture par mode de suppression (fin/milieu/swipe/édition), nettoyage pins/liens/fils.
- [ ] **Step 3:** Subagent C — tests et documentation : tests existants sur la suppression de messages (fichier:ligne, scénarios couverts), comportement documenté dans le README (limites assumées ?), historique git du mécanisme.
- [ ] **Step 4:** Review principale — recouper A/B/C contre le code réel, formuler UNE hypothèse de cause racine par mode de suppression, décider le fix minimal.

## Task 1 — résultats intermédiaires (reviewés dans la session principale)

- **A (déclencheurs + ordre) — vérifié par relecture directe :**
  - `trigger('MESSAGE_DELETED')` (`index.js:900-916`) ne purge rien : il tamponne le nom d'événement et arme l'autosync débouncé. Aucun handler `MESSAGE_EDITED`/`MESSAGE_UPDATED` dans `src/` (absence vérifiée par grep).
  - **Course confirmée dans le code** : dans `eventbase-reply.js`, le retrieval est awaité en `:214-222`, l'autosync d'avant-réponse (ghosting seulement) n'est awaité qu'en `:225` — le commentaire `:203-206` assume « auto-sync reads it now, beside the search ». Aucun happens-before entre search et purge.
  - Avec ghosting coupé : aucun autosync avant-réponse du tout ; seul le run débouncé post-suppression peut purger, sans synchronisation avec le retrieval.
  - `rewindStoryState` (index.js:908) ne touche que la note Story State — aucun appel EventBase.
  - Chemins manuels (Sync chat, `/vf-sync`, Vectorize Content) : `isAutoSync: false` en dur (`eventbase-chat-sync.js:453`) → gate `:361` jamais franchi → **pas de purge par sync manuelle**, même si l'état « vectorization-ahead » est reconnu (`content-vectorizer.js:881`).
  - Seul site d'appel de `removeEventsOfDeletedMessages` : `eventbase-workflow.js:361`.
- **C (tests/docs/historique) — vérifié par relecture directe :**
  - Couvert : suppression de fin de chat pure (core `eventbase-deleted-messages-core.test.js:29`, intégration autosync `eventbase-deleted-messages.test.js:184` avec pins/liens :243), suppression milieu-de-chat comme **refus explicite** (core :72 `story-moved`, intégration :235), résumé en tête comme refus.
  - **Trous de couverture = exactement le signalement :** (1) aucun test ne fait suppression → renvoi → retrieval et n'asserte l'absence des anciens événements (`retrieveEvents`/`retrieveEventsForTurn` sont des `vi.fn()` nus, test file :87-88 — vérifié) ; (2) aucun test du chemin manuel (`isAutoSync:false`) ; (3) aucun test swipe d'un message déjà lu, ni édition ; (4) autosync coupé au moment de la suppression non testé ; (5) suppression puis **re-growth au-delà du tip avant le prochain run autosync** non testé — la doc technique (`Doc/technical/auto-sync.md:365`) dit que ce cas « isn't caught here ».
  - Documenté : `README.md:1036` (« Pour le nettoyage EventBase, garde Auto-sync this chat actif… vérifie la collection dans Database Browser ») et `Doc/technical/auto-sync.md:173,365` — fin-de-chat + prochain run autosync est l'intention documentée ; le timing et tail-only ne sont pas dits clairement côté utilisateur, et Sync chat manuel est présenté comme l'alternative (`README:175`) sans avertir qu'il ne purge pas.
  - Historique : mécanisme introduit le 2026-12-09 (`2c30159a` cœur, `c2a182de` câblage autosync) + 6 commits de garde le même jour.
  - UI : le warning « shorter than what EventBase read » (`autosync-page-markup.js:178-182`, vérifié) n'existe que si autosync est actif pour ce chat ; il renvoie vers Sync chat « reads what EventBase has not read » — pas vers une purge.
- **B (cœur + gardes) — vérifié par relecture directe :**
  - Identification (`eventbase-deleted-messages-core.js:77-103`, vérifié) : candidats = événements avec `source_window_end >= longueur actuelle` (:80) ; exige qu'au moins un événement conservé finisse exactement à la fenêtre conservée la plus haute **et** que ses hashes soient toujours aux mêmes positions (`holdsItsMessages`, :58-61/:87-88, sinon refus `story-moved`) ; chaque candidat doit remplir sa fenêtre (:94), ses hashes post-coupure absents de **tout** le chat (:92,97), ses hashes pré-coupure restés en place (:99, sinon refus global `moved-at-the-cut` :100), et avoir un `read_started_at` >= celui du dernier conservé (:101, sinon conservé en silence).
  - Gardes store (`eventbase-store.js:688-709`, vérifié) : tip inconnu ou `tip <= messages.length` → 0 (:691) ; cache de refus par `tip:length` (:693) ; lecture collection en échec → 0 (:698-702) ; refus cœur → log **verbose seulement** (:706, vérifié) + cache (:707). Suppression par point hash (`deleteVectorItems`, :713), pins dépinés (:722), liens StoryArc entrants retirés (:727), journal/tip/marker réenroulés en cas de succès (:740-762).
  - Modes : (a) fin de chat = seul mode ciblé, conditionnel ; (b) milieu = refus `story-moved` par design, fenêtres suivantes restent « lues » par hash-set ; (c) swipe et (d) édition = gate tip no-op (longueur inchangée), autre chemin de remplacement de fenêtre après relecture — mais un edit dans la dernière fenêtre conservée bloque aussi la purge de fin (`story-moved`).

### Review croisée finale — hypothèses par mode (une cause par mode, pas un fix unique)

| Mode utilisateur | Cause racine | Preuve |
|---|---|---|
| **Fin de chat + autosync ON + renvoi rapide** | Purge jamais exécutée avant le retrieval de la 1re réponse (course), et/ou chat **repassé au-delà du tip** avant le prochain run → gate `tip <= length` (`store:691`) puis refus `story-moved` : les anciens événements ne sont plus jamais purgés | A : retrieval awaité avant autosync (`eventbase-reply.js:214-225`) ; B : gate + refus silencieux ; C : cas re-growth documenté non rattrapé (`auto-sync.md:365`) |
| **Fin de chat + autosync OFF / Sync chat manuel** | La purge ne tourne **jamais** : seul appelant derrière `if (isAutoSync)` (`workflow:361`), manuel = `isAutoSync:false` en dur (`chat-sync:453`) | A+B+C convergents ; README:1036 ne le dit qu'à demi (« garde Auto-sync actif ») alors que Sync chat est vendu comme l'alternative manuelle |
| **Suppression au milieu du chat** | Refus `story-moved` **par design** : les positions suivantes ont bougé, le cœur ne peut pas prouver « seule la fin a été perdue » | Core :87-88 ; tests core:72 / intégration:235 verrouillent ce refus |
| **Swipe/édition d'un message déjà lu** | Mécanisme de purge no-op (longueur inchangée) ; le remplacement passe par la relecture de fenêtre, donc retrieval de la réponse suivante potentiellement sur l'ancien texte | B §3c/d ; `findReplacedEvents` (`window-replacement-core:86-101`) |

- **Écart entre subagents :** aucun sur les faits. B signale en plus que les refus sont invisibles (log verbose, warning UI seulement si autosync actif et ne mentionnant pas la purge, `autosync-page-markup.js:178-182` vérifié) — l'utilisateur ne peut pas savoir pourquoi sa mémoire n'a pas été nettoyée.
- **Manquant refusé à tort (risque Task 2) :** généraliser la purge aux suppressions milieu-de-chat par hash global heurterait les cas résumé (messages remplacés par un résumé dont les événements doivent rester) — hors fix minimal, à décider séparément.

### Task 2 — cadrage selon le mode réel de l'utilisateur (recommandation de review)

1. **Fin de chat (quel que soit autosync) :** exécuter la purge des événements de fin supprimée **avant le retrieval** dans le reply step quand `tip > longueur du chat` (lecture/suppression backend uniquement, aucun appel modèle ; le gate tip rend le coût nul en régime établi, le cache de refus borne les rechecks), et/ou l'appeler aussi sur les runs manuels (Sync chat / Vectorize) en ne gardant que `capAutoSyncMarker` réservé à l'autosync. Couvre course + re-growth + autosync coupé pour le mode fin-de-chat.
2. **Milieu de chat / swipe / édition :** ne pas heurter — concevoir une identification par hashes orphelins distinguant suppression et résumé est un chantier séparé ; en attendant, rendre le refus visible (statut/UI au lieu du log verbose) pour ne plus promettre silencieusement un nettoyage qui n'aura pas lieu.
3. Tests de régression dans les trous nommés par C : suppression→renvoi→retrieval (1re réponse incluse), chemin manuel, re-growth au-delà du tip avant run.

## Task 2: Fix minimal à la cause racine (après review)

- [x] **Step 1:** Tests rouges prouvés — `tests/eventbase-autosync-in-use.test.js` (snapshot à la suppression malgré re-growth ; purge même autosync coupé ; fallback avant-réponse) et `tests/interceptor-master-switch.test.js` (purge awaitée avant retrieval, ghosting coupé) : 4 rouges avant fix.
- [x] **Step 2:** Fix minimal — `noteMessagesDeleted` (`eventbase-chat-sync.js`) capture le snapshot du chat raccourci dès `MESSAGE_DELETED` (`index.js:910`) et purge en file sérialisée sur ce snapshot ; `purgeDeletedTailEventsBeforeReply` attend cette purge puis purge l'état courant si rien n'a été noté ; le reply step l'await **avant** le retrieval (`eventbase-reply.js`). Volontairement hors scope : chemins manuels Sync/Vectorize (le snapshot couvre déjà la suppression en fin de chat, autosync coupé ou non — nettoyage sans appel modèle), milieu de chat (refus `story-moved` inchangé), swipe/édition déjà lus.
- [x] **Step 3:** Suites vertes — ciblé : autosync-in-use 41, interceptor+parallel+deleted-messages+core+shorter 71, h0+write-back 44 ; `npm test` complet : 344 fichiers, 5465 tests verts (lint/knip/checks inclus). Mocks `eventbase-chat-sync.js`/`index.js` mis à jour dans 4 fichiers de test.
- [x] **Step 4:** Review finale du diff (4 fichiers prod, +80/-4) ; commit/push **en attente de demande explicite** (non fait). Résiduels assumés : await de purge non borné par le Retrieval timeout (lecture backend unique, commencée à la suppression) ; snapshot unique par process (bascule de chat ultra-rapide entre deux suppressions non couverte) ; refus toujours en log verbose.

## Amendements Phase 0 — 17/12/2026 (après audit)

L'audit du 17/12 a reproduit un défaut de la version initiale du correctif et invalidé plusieurs résiduels :

- **Sur-suppression d'événements neufs.** `findEventsOfDeletedMessages` retirait tout événement de fenêtre au-delà de la longueur du snapshot, y compris un événement créé par une extraction du chat ré-étendu entre la suppression et la purge (reproduction pure : `new6`/`new8` retirés).
- **Attente non bornée** avant chaque réponse, et **snapshot unique** (un snapshot par process, écrasé ou bloquant une autre collection ; messages copiés en surface).
- **Cache de refus** jamais effacé aux resets/imports, et **progression** (tip, fenêtres) pouvant être réécrite par une purge tardive après un autre run.
- **Docs contradictoires** : README exigeait encore Auto-sync actif ; `auto-sync.md` disait que le re-growth n'était pas rattrapé.

### Changements livrés

- **Cœur pur** (`eventbase-deleted-messages-core.js`) : `findEventsOfDeletedMessages(..., { liveStoryHashes })` garde un événement dont tous les messages sont encore tenus par le chat vivant à leurs places (nouveaux événements d'un chat ré-étendu ; un message renvoyé verbatim garde aussi son événement plutôt qu'un retrait sur supposition). Refus et critères existants inchangés.
- **Store** (`eventbase-store.js`) : `removeEventsOfDeletedMessages(..., { chatUUID })` résout le chat vivant si l'UUID correspond et transmet `liveStoryHashes` ; ne réécrit plus fenêtres/tip/marker si une autre lecture a avancé le tip entre-temps (`progressAdvanced`) ; le cache de refus est effacé par `clearWindowCache`, `clearCachesForDeletedOrImportedCollection` (reset, import, suppression, vidage).
- **Orchestration** (`eventbase-chat-sync.js`) : snapshots copiés (nom, texte, hash, drapeaux — pas de mutation par l'hôte), indexés **par collection** et drainés par une file unique ; chaque snapshot attend un run auto-sync déjà en lecture (jamais un run en attente de purge → pas d'interblocage) ; `runAutoSync` attend les purges avant de lire ; `purgeDeletedTailEventsBeforeReply(settings, inUse, timeLimitMs)` attend la purge puis vérifie le chat courant, **borné par le Retrieval timeout** et poursuit en arrière-plan au-delà ; le reply step passe le timeout, le workflow passe `chatUUID`.
- **Tests** : cœur (+2 : événement neuf conservé, renvoi verbatim conservé) ; intégration store (+2 : purge tardive d'un snapshot après ré-extraction garde les événements neufs ; reset efface le refus) ; auto-sync (+4 : snapshot immuable malgré mutation hôte, attente bornée + purge en fond, pas d'interblocage run/purge, deux collections conservées) ; interceptor (3e argument timeout). Ciblé : 109/109 verts (core+intégration+auto-sync+interceptor+parallel-bounds) ; EventBase 814/814.
- **Docs** : README AutoSync/limites, `Doc/technical/auto-sync.md`, `Doc/HISTORIQUE-ET-ROADMAP.md` (§1.8) et FAQ alignés ; contrat de vérité documentaire (`tests/docs-truth.test.js`) étendu.

### Résiduels après amendements

- Suppression au **milieu** du chat, résumés sans source de messages et édition/swipe restent non purgés automatiquement ; le refus n'est toujours visible qu'en log Verbose (la visibilité UI et l'audit d'occurrences sont en Phase 1).
- Une purge **directe** avant réponse et un drain de snapshots peuvent encore se chevaucher dans une fenêtre étroite ; les gardes chat vivant + progression empêchent la perte de nouveaux événements, mais il n'y a pas de verrou unique couvrant les deux chemins.
- Au-delà du timeout, la purge poursuit en arrière-plan (choix délibéré) ; un test sur hôte TauriTavern réel avec Qdrant lent reste à faire.
- Commit/push toujours en attente d'une demande explicite.
