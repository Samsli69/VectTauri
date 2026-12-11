# Rapport d'audit — VectTauri au 7 décembre 2026

État audité : `main` à `c1b6fb3c` (port VectFox 4.1.9 fusionné, plus deux correctifs).

Ce rapport répond à trois questions :

1. Reste-t-il des choses à corriger ?
2. Quel est l'écart réel avec `lunarcadedigital/VectTauri` et `KritBlade/VectFox` ?
3. Quelles fonctionnalités ajouter, d'après la recherche récente et au-delà de ce que contient déjà `~/Documents/vecttauri-research` ?

**Méthode.** Deux analyses multi-agents en lecture seule. Chaque trouvaille a été relue par un second agent chargé de la réfuter ; seules celles qu'il a reproduites sont marquées « confirmé ». Pour les idées, chaque papier cité a été ouvert par un vérificateur, qui a aussi contrôlé que l'idée n'est pas déjà dans le code. Rien n'a été modifié dans le dépôt, à part ce rapport et son annexe.

**Limite.** Rien n'a été exécuté dans TauriTavern : les bugs sont établis par lecture du code et, pour deux d'entre eux, par un petit script Node.

> **Mise à jour du 9 décembre 2026** (`main` à `b4258326`, poussé sur `origin`) ; `npm test` passe en entier (300 fichiers, 4636 tests). Rien n'a été essayé dans TauriTavern.
>
> - **Nouveau port de VectFox** : `Dev` jusqu'à **4.1.19** (`0114092c`) et `Similharity-Plugin-Dev` jusqu'à **4.0.5** (`1118d29f`), fusionnés en `9cf85a31`. La partie Similharity est reprise à la main dans le shim : collections propres recréées après une suppression, échecs Qdrant remontés dans un toast, format Google de Jev / Gemini Decision. Le lot de liens StoryArc propre à VectTauri est gardé et passe par la file d'appels d'upstream. La section 2 décrit encore l'écart à 4.1.9.
> - **Nouvelle fonctionnalité, hors liste** : effacer la mémoire d'une route abandonnée. Quand des messages sont supprimés en fin de chat, la synchro automatique efface les événements tirés de ces messages avant la réponse suivante, avec leurs épingles et leurs liens StoryArc. Un résumé, une suppression au milieu du chat ou une régénération n'effacent rien. Conception et plan dans `docs/superpowers/`, doc dans `Doc/technical/auto-sync.md`. Limites, toutes du côté où la mémoire est gardée : les routes enregistrées avant cette version ne sont jamais effacées ; après un Flatten, une vraie suppression peut être refusée ; tant qu'un chat résumé n'a pas repoussé, chaque nouvelle longueur relit la collection une fois ; une fenêtre coupée qui n'avait stocké aucun événement garde ses messages restants non relus.
> - **Groupe A (section 5)** : la pré-recherche spéculative est **écartée** (gain trop faible pour l'usage visé). Les étiquettes « actuel / ancien » sont **faites** (fusionnées en `1f584c31`) : un événement du bloc injecté porte « changed_since: msg N (may be outdated) » quand un événement plus récent touche les mêmes personnes ou le même objet (lien, lieu, état, allégeance, objet), dans le bloc ou dans la collection du chat. L'index des sujets est tenu en mémoire, construit à la lecture que la synchro fait déjà une fois par chargement de page, puis suivi à chaque insertion, suppression et modification. Réglage avancé « Mark outdated events », actif par défaut ; coupé, le bloc est identique à avant. Limites connues, non corrigées : une lecture de collection en cours peut écraser l'index avec un état un peu ancien ; un vidage partiel peut laisser des entrées périmées jusqu'au chargement suivant ; la numérotation StoryArc ne suit pas celle du bloc ; les espaces internes des noms ne sont pas normalisés. Le **remplissage des places par diversité** est **fait** aussi (fusionné en `8809d5d3`) : à la fin de la recherche normale, chaque événement d'un type déjà retenu fait perdre au suivant de ce type 15 % de son score (réglage avancé « Event variety », 0 à 0,5 ; 0 garde les meilleurs scores comme avant). Agent Mode en profite ; StoryArc n'est pas touché. Limites connues, non corrigées : l'inspecteur de recherche montre un événement qui a cédé sa place comme « sous le top K » ; un score NaN passe en dernier ; tous les événements « other » comptent comme un seul type. La **réutilisation au swipe** est **faite** aussi (fusionnée en `b4258326`) : un swipe ou une régénération reprend la recherche mémoire de la réponse précédente, sans embeddings, recherche, routeur StoryArc ni planificateur, quand rien de ce qu'elle a lu n'a changé (chat, texte de recherche, collections fouillées et leur rôle, réglages simples) et en moins de 5 minutes. Toute écriture dans une collection, une épingle, une suppression, un changement de collection ou de noms StoryArc l'oublie, même pendant la recherche. Réglage avancé « Reuse memory on swipe », actif par défaut. Limites connues : un changement de modèle à l'intérieur d'un profil SillyTavern n'est pas vu (5 minutes au plus) ; une réponse qui réutilise n'enregistre pas de trace dans l'inspecteur ; non vérifié dans TauriTavern que le chat passé au swipe exclut bien la réponse refaite (sinon le swipe cherche à nouveau, sans rien de périmé). Les **indices de présence** sont **faits** aussi (branche `feat/presence-hints`) : les personnages connus du chat (champ `characters` des événements de sa collection, fusions d'entités StoryArc appliquées) nommés dans les 4 derniers messages non système sont « présents » ; chaque événement du bloc qui n'en nomme pas certains porte « not_present: Aria, Marc (may not know this) », jamais un filtre. Le narrateur et les noms de persona de l'utilisateur ne comptent pas. Réglage avancé « Presence hints », actif par défaut ; coupé, le bloc est identique à avant. Limites connues : un nom cité n'est pas toujours quelqu'un de présent (« Aria me manque ») ; un témoin silencieux peut manquer dans `characters` ; les personnages connus seulement d'autres chats ou d'archives ne sont pas détectés.
> - **Mise à jour du 10 décembre 2026 (lot 1, branche `fix/audit-lot-1`)** ; `npm test` passe en entier (305 fichiers, 4699 tests). Chaque correctif a un test vu échouer puis passer, puis deux relectures indépendantes ; deux problèmes importants qu'elles ont trouvés sont corrigés aussi.
>   - **Point 12** corrigé : « tout purger » n'efface plus les compteurs du cache ; un compteur global de purges les complète, et une liste lue pendant la purge n'est plus mise en cache.
>   - **Index de payload refusé** corrigé : un index que Qdrant refuse (réponse 4xx sur la requête) est journalisé et la passe continue sur les autres champs ; une absence de réponse (réseau, 5xx, 401/403/404/408/429/499, stockage endommagé) remonte toujours. Limite : l'index du journal des changements garde l'ancien comportement.
>   - **Hash des clés LoreBase** corrigé : un SHA-256 en JS pur (`src/shared/sha256.js`) remplace le FNV quand `crypto.subtle` manque. Les points déjà écrits sous l'ancien identifiant FNV sont remplacés à la prochaine écriture de l'entrée et atteints par sa suppression (une requête de suppression de plus par lot écrit).
>   - **Test instable** corrigé : `query-embedding-retry.test.js` simule le SHA-256 et n'attend plus de vraie tâche.
>   - **Étiquettes « ancien », limites 1 et 2** corrigées : une insertion, suppression ou modification faite pendant la lecture de la collection n'est plus perdue ; un vidage qui échoue en cours oublie l'index de la collection, qui se reconstruit.
>   - **Inspecteur** : un événement qui a cédé sa place à Event variety, ou écarté parce qu'il est déjà un Core Fact, a maintenant son propre motif au lieu de « Below top-K ».
> - **11 décembre 2026** : portage de VectFox 4.1.20 à 4.1.27 ; le README annonce maintenant la version 4.1.27 et son historique liste les portages 4.1.19 et 4.1.27.
> - **Reste ouvert** : les README JP/KR/ZH et l'image inutilisée (section 4) ; les autres écarts du shim (signal d'annulation, PATCH sans tenant) ; le point 5 côté TauriTavern ; les limites 3 et 4 des étiquettes, NaN et « other » de la diversité, et celles de la réutilisation au swipe ; les tests manquants des points 2, 15 et 17.

---

## 1. En bref

- **lunarcadedigital/VectTauri : rien à reprendre.** Son dernier commit date du 18 novembre et tout son code est dans notre `main`.
- **KritBlade/VectFox (Dev 4.1.9) : aucun code d'upstream ne nous manque.** Les 105 fichiers de `src` qui diffèrent sont des renommages (31), des adaptations ou ajouts VectTauri (47) et des fichiers propres à nous (26). Côté docs, toutes les pages et images de Dev sont chez nous.
- **Bugs : 0 grave dans le port lui-même, mais 1 bug sérieux dans le shim Qdrant** (les vecteurs LoreBase ne sont jamais supprimés), 3 de gravité moyenne, 1 incertain et une quinzaine de mineurs, presque tous dans le code propre à VectTauri (caches, shim, Core Facts).
- **Docs : le README est en retard** (dit « 4.0.0 », ne parle pas de la vue Standard/Advanced) et une page décrit une fonctionnalité qui n'existe plus.
- **Idées : 37 proposées, 35 gardées après vérification.** Une dizaine ne coûtent aucun appel au modèle. La liste priorisée est en section 5, le détail dans [RAPPORT-AUDIT-annexe-idees.md](RAPPORT-AUDIT-annexe-idees.md).

---

## 2. Écart avec les deux dépôts

### lunarcadedigital/VectTauri (remote `upstream`)

| Branche | Dernier commit | Commits qu'on n'a pas | Commits qu'on a en plus |
|---|---|---|---|
| `main` | 18 nov. 2026 | 0 | 1 747 |
| `experimental` | 18 nov. 2026 | 0 | 1 730 |

Notre `main` contient les deux branches en entier. Il n'y a rien à surveiller tant que ce dépôt ne bouge pas.

### KritBlade/VectFox (remote `vectfox`, branche `Dev`, 4.1.9)

Le compte de commits (191 d'avance, 170 de retard) ne veut rien dire : nos ports ont changé les identifiants et parfois les titres. En contenu :

| Zone | Fichiers qui diffèrent | Ce que c'est |
|---|---|---|
| `src` | 105 | 31 renommages seuls, 47 adaptations ou ajouts VectTauri, 26 fichiers propres à nous, 1 fichier renommé. **0 fichier présent seulement chez Dev, 0 correctif d'upstream manquant.** |
| `src`, en lignes | — | 942 lignes seulement chez Dev, 9 426 seulement chez nous |
| Docs et ressources | 39 | 0 seulement chez Dev, 4 seulement chez nous, 35 qui diffèrent (surtout la reformulation « plugin » → « transport intégré ») |
| `README.md` | — | Document différent : 968 lignes en français contre 306 en anglais |

Les 26 fichiers propres à VectTauri : le shim (`builtin-*.js`), les trois caches, `src/features/vecttauri/` (Core Facts, Story State, inspecteur de recherche), les épingles, le boost par mots-clés *(supprimé le 7 décembre 2026)*.

**Seul comportement d'upstream qu'on ne fait pas :** la suppression au démarrage des collections retirées (personnages, documents, anciens lorebooks). C'est marqué comme voulu dans le code, mais voir le point 15 plus bas. *(Rebranchée le 7 décembre 2026, voir la section 3.)*

### Plugin Similharity (branche `Similharity-Plugin-Dev`, 4.0.2)

Le shim a été comparé au plugin sur les 29 routes que `src` appelle. Ce qui correspond : formule de reclassement, préfiltres hybrides, numéros de changement, ordre des écritures, routes LoreBase, codes de statut de Jev, liste des index, pagination. Les deux commits postérieurs à 4.0.0 sont couverts : les redirections avec clé sont refusées partout (plus strict que le plugin), et l'annulation couvre les 8 routes du plugin. Les écarts sont listés en section 3.

---

## 3. Bugs et écarts à corriger

Gravité : **haute** = perte ou corruption visible, **moyenne** = mauvais comportement qu'un utilisateur rencontre, **basse** = cas rare, latent ou cosmétique.

> **Mise à jour du 7 décembre 2026 : les choix laissés ouverts sont tranchés et appliqués** ; `npm test` passe en entier.
>
> - **15, collections retirées** : la suppression au démarrage est rebranchée, au même endroit que dans VectFox `Dev`. Elle efface définitivement les anciennes collections de personnages, de documents et de lorebooks, après avoir déplacé les verrous des anciens lorebooks vers les sélections LoreBase. Aucun test ne couvre ce chemin de démarrage.
> - **18, miroir de configuration LLM** : supprimé (usage sur desktop). Une clé `vecttauri_llm_config_mirror_v1` peut rester dans le localStorage ; plus rien ne la lit.
> - **20, boost par mots-clés du shim** : retiré. Le shim renvoie le cosinus seul ; le score par mots-clés ne s'applique plus qu'une fois, dans `vector-api.js`. L'effet sur le classement de Standard n'a pas été mesuré.
> - **5, repli sur le fetch natif** : le fetch natif reçoit `maxRedirections: 0`, donc une redirection revient en réponse 3xx et échoue sans que la clé parte vers un autre hôte. Le test prouve que l'option est transmise, pas qu'une redirection est refusée ; l'option est celle de `window.__TAURI__.http.fetch`, non vérifiée pour `window.__TAURITAVERN__.http.fetch`.
> - **RRF sur Qdrant** : le shim envoie toujours `{ fusion: 'rrf' }`, comme le plugin, et ne transmet plus `rrfK`. La constante par défaut de Qdrant est 2, pas 60 : sur Qdrant 1.16+, LoreBase et la recherche du Database Browser fusionnaient donc à k=60 là où VectFox fusionne à k=2. La recherche d'événements d'une réponse n'était pas touchée. Les trois phrases de doc sont de nouveau exactes.
> - **URL Qdrant sans clé** : le refus est gardé, sans changement.

### À corriger en premier

> **Mise à jour du 7 décembre 2026 : les points 1 à 4 sont corrigés**, chacun avec un test vu échouer puis passer ; `npm test` passe en entier.
>
> - **1** : la suppression par hash ne filtre plus que sur le hash du payload, comme le plugin. Les vecteurs LoreBase déjà orphelins restent dans Qdrant : il faut reconstruire une fois les livres concernés.
> - **2** : une branche reprend les épingles du parent pour les événements copiés, et l'épingle d'un événement remplacé passe à son remplaçant. La recopie vers une branche n'est testée que par sa fonction de sélection, pas de bout en bout ; le cas « rien ne remplace l'événement » est codé sans test.
> - **3** : l'embedding des insertions Qdrant ne passe plus par le cache de requêtes.
> - **4** : le shim rejette dès l'annulation, et le signal est transmis à l'embedding des insertions (Qdrant et Standard). Le gestionnaire continue seul après l'annulation, comme un serveur dont le client est parti.
>
> Le point 5 et tout le reste de ce rapport sont inchangés.

| # | Gravité | Problème | Où | Statut |
|---|---|---|---|---|
| 1 | Haute | **Les vecteurs LoreBase ne sont jamais supprimés de Qdrant.** Sur une collection partagée ou un livre LoreBase, la suppression par hash ajoute une condition sur l'identifiant du point que le vrai plugin n'a pas. Les points LoreBase sont stockés sous un UUID, donc rien ne correspond, et la route répond quand même « supprimé ». Les anciennes parties d'entrées modifiées ou désélectionnées continuent de sortir dans les recherches. | [builtin-qdrant.js:566](src/features/vector-backend/builtin-qdrant.js:566) et `:903` | Confirmé par le vérificateur et par moi. Le test existant (`builtin-qdrant.test.js:211`) utilise `arrayContaining` et ne voit donc pas la condition en trop. Les points stockés sous leur hash sont, eux, bien supprimés |
| 2 | Moyenne | **Les épingles Core Facts ne suivent pas une branche**, ni les événements qui remplacent une fenêtre relue. Une conversation dérivée démarre sans aucun Core Fact, sans message. Un événement épinglé à la main dont la fenêtre est ré-extraite sort du bloc en silence. | [eventbase-fork.js:218](src/features/eventbase/eventbase-fork.js:218) | Confirmé |
| 3 | Moyenne | **L'insertion Qdrant passe par le cache d'embeddings des requêtes.** Deux effets : chaque lot inséré chasse les vecteurs de requête du cache (256 entrées), donc les swipes repaient leur embedding ; et une copie « hedge » rejoint la requête bloquée au lieu d'en ouvrir une nouvelle, ce qui annule l'intérêt du hedge. | [builtin-qdrant.js:601](src/features/vector-backend/builtin-qdrant.js:601) | Confirmé (les deux effets) : la ligne 601 n'a ni `skipCache` ni signal, alors que le chemin Standard les passe |
| 4 | Moyenne | **Le shim ne peut pas rejeter tant que son gestionnaire tourne.** Si le serveur d'embedding ou `/api/vector/insert` ne répond pas, le délai de 120 s de l'insertion et le bouton Stop n'ont aucun effet. Pour les sources locales, sans hedge, l'extraction ou l'import reste bloqué. | [builtin-similharity.js:1105](src/features/vector-backend/builtin-similharity.js:1105) | Confirmé. Limité à l'étape d'embedding et à l'appel `/api/vector/insert` : les requêtes HTTP du shim vers Qdrant ont, elles, signal et délai. `dev_helper.md:124` est donc faux pour le transport intégré |
| 5 | Incertaine | **Redirection refusée puis repli sur le fetch natif Tauri avec la clé Qdrant.** Rien dans ce dépôt ne prouve que ce fetch respecte `redirect: 'error'`. S'il suit les redirections, la clé peut partir vers un autre hôte. À vérifier dans le code de TauriTavern. | [builtin-qdrant.js:161](src/features/vector-backend/builtin-qdrant.js:161) | Incertain : le repli avec la clé est vérifié, le comportement du fetch natif ne l'est pas. Si ce fetch suit les redirections en gardant les en-têtes, c'est moyen à haut |

### Caches (code propre à VectTauri)

> **Mise à jour du 7 décembre 2026 : les points 6 à 11 sont corrigés**, chacun avec un test vu échouer puis passer. **Le point 12 reste ouvert** : la course entre une liste en cours et la purge totale n'a pas pu être reproduite en test, donc le code n'a pas été touché.
>
> - Le cache StoryArc expire maintenant après 5 minutes (durée reprise du cache Core Facts) et n'est plus servi si le backend ou le serveur Qdrant a changé.
> - Une collection qui contient des éléments mais aucun événement EventBase est relue à chaque fois, puisqu'elle ressemble à une liste dégradée.
> - `tests/query-embedding-retry.test.js` a échoué une fois sur trois passages de la suite complète ; il dépend du temps et semble instable sous charge. *(Corrigé le 10 déc.)*

| # | Gravité | Problème | Où | Statut |
|---|---|---|---|---|
| 6 | Basse | Cache d'embeddings : une requête annulée reste « rejoignable » quelques millisecondes ; un nouvel appelant reçoit une annulation qu'il n'a pas causée. Même famille que le bug `getQueryVectors` déjà corrigé. | [embedding-cache.js:236](src/features/vector-backend/embedding-cache.js:236) | Confirmé |
| 7 | Basse | Cache StoryArc : l'invalidation ne compte que pour les clés déjà connues, donc une liste lue juste avant une écriture peut être mise en cache. Reproduit avec Node. | [story-arc-events-cache.js:63](src/features/eventbase/story-arc-events-cache.js:63) | Confirmé |
| 8 | Basse | Cache StoryArc : sur Standard, une liste dégradée (hashes seuls après une erreur) est mise en cache comme « aucun événement » pour toute la session. | [story-arc-retrieval.js:150](src/features/eventbase/story-arc-retrieval.js:150) | Confirmé |
| 9 | Basse | Cache StoryArc : modifier les champs d'un événement dans le Database Browser ne l'invalide pas. | [chunk-visualizer.js:426](src/features/database-browser/chunk-visualizer.js:426) | Confirmé |
| 10 | Basse | Cache StoryArc : pas d'expiration, et pas vidé quand on change de serveur Qdrant ou de backend. | [story-arc-retrieval.js:196](src/features/eventbase/story-arc-retrieval.js:196) | Confirmé |
| 11 | Basse | Cache Core Facts : une lecture ratée est gardée 5 minutes comme si elle était complète, donc le bloc disparaît sans message. | [eventbase-core-facts.js:101](src/features/vecttauri/eventbase-core-facts.js:101) | Confirmé |
| 12 *(corrigé le 10 déc.)* | Basse | Cache du shim : « tout purger » remet les compteurs à zéro au lieu de les incrémenter ; une liste en cours peut remettre en cache des enregistrements purgés (limité par le rechargement demandé). | [builtin-similharity.js:174](src/features/vector-backend/builtin-similharity.js:174) | Confirmé |

### Recherche et réponse

> **Mise à jour du 7 décembre 2026 : les points 13, 14, 16 et 17 sont corrigés.** Les trois premiers ont un test vu échouer puis passer ; le 17 est une ligne de code sans test, aucun banc ne couvrant les boutons Story State. **Les points 15 et 18 restent ouverts** : ce sont des choix à faire (pour le 18 : supprimer le miroir, ou le rebrancher s'il sert encore sur mobile).
>
> - 13 : si tous les événements d'un bloc StoryArc sont déjà des Core Facts, le tour retombe sur la recherche normale.
> - 16 : l'étape s'appelle maintenant « Standard, which embeds the search text first » quand l'hôte fait l'embedding, et son conseil cite l'embedding et la base.

| # | Gravité | Problème | Où | Statut |
|---|---|---|---|---|
| 13 | Basse | Le dédoublonnage contre les Core Facts ne tourne que dans la recherche normale. Avec StoryArc ou Agent Mode, un événement épinglé peut être injecté deux fois. Antérieur au port. | [agentic-retrieval.js:152](src/features/eventbase/agentic-retrieval.js:152) | Confirmé |
| 14 | Basse | Le Summarizer lit toute la collection sans signal d'annulation quand la « pointe » n'est pas en mémoire ; la lecture continue après la fin du délai. | [summarizer-injection.js:445](src/features/eventbase/summarizer-injection.js:445) | Confirmé |
| 15 | Basse | `retired-collections.js` importe une fonction que notre index n'exporte pas : le module ne peut pas se charger. Personne ne l'importe aujourd'hui, donc rien ne casse, mais le commentaire qui justifie de ne pas supprimer les collections retirées décrit mal upstream, et les verrous des anciens lorebooks ne sont jamais migrés. À décider : rebrancher, ou supprimer le module et son test. | [retired-collections.js:8](src/app/retired-collections.js:8), [network-startup.js:131](src/app/network-startup.js:131) | Confirmé |
| 16 | Basse | Sur Standard avec embedding côté hôte, un fournisseur d'embedding lent donne un toast qui accuse la base vectorielle (« searching … on Standard ») et envoie l'utilisateur au mauvais diagnostic. | [standard.js:512](src/features/vector-backend/standard.js:512) | Confirmé |
| 17 | Basse | Story State : les boutons manuels passent le chat brut, la mise à jour automatique passe les messages « en ordre d'histoire ». Le curseur est dans deux systèmes d'index. | [settings-panel.js:1727](src/features/settings-panel/settings-panel.js:1727) | Confirmé |
| 18 | Basse | Le miroir de configuration LLM est lu mais jamais écrit ; Story State peut retomber sur des valeurs d'une ancienne version. | [llm-config-store.js:130](src/features/vecttauri/llm-config-store.js:130) | Confirmé |

### Textes et petits écarts

> **Mise à jour du 7 décembre 2026 : les points 21 et 22 sont corrigés** ; `npm test` passe en entier (290 fichiers, 4499 tests).
>
> - **21** : la ligne `[EventBase] Final events after dedup + trim: N` est revenue, avec un test vu échouer puis passer.
> - **22** : `npm test` relance `knip --production`. Il signalait 18 exports sans usage dans le code livré :
>   - **un vrai défaut** : `manifest.json` désigne le hook `onUpdate`, que le `index.js` racine n'exportait pas, donc le rechargement après mise à jour ne tournait jamais. Il est réexporté, et `tests/manifest-hooks.test.js` vérifie que chaque hook du manifeste est exporté ;
>   - `keyword-boost.js` est supprimé avec ses deux fichiers de tests (plus rien ne l'utilisait depuis le retrait du boost ; VectFox ne l'a pas) ; le seul test direct du découpage CJK est déplacé dans `bm25-scorer.test.js` ;
>   - trois fonctions appelées seulement par des tests sont supprimées avec leurs tests (`combineWithCoreFacts`, `latestStoryTime`, `readCollectionLinkCoverage`), deux réexports inutiles retirés, et quatre fonctions de test marquées `@internal`.

| # | Gravité | Problème | Où | Statut |
|---|---|---|---|---|
| 19 | Basse | Quatre textes parlent encore de l'interrupteur « Turn off model thinking », remplacé chez nous par le menu « Reasoning effort » (un toast, la page AgentMode, un message d'erreur, une page de doc). | [model-config-notifier.js:124](src/shared/model-config-notifier.js:124), [agentmode-page-markup.js:91](src/features/settings-panel/agentmode-page-markup.js:91), [llm-provider-call.js:658](src/features/llm-provider/llm-provider-call.js:658), [story-arc.md:97](Doc/features/story-arc.md:97) | Confirmé |
| 20 | Basse | Le shim applique encore le boost par mots-clés qu'upstream a retiré. Sur Standard, le score renvoyé n'est donc pas la similarité cosinus. À décider : le retirer, ou le documenter comme différence voulue. | [builtin-similharity.js:594](src/features/vector-backend/builtin-similharity.js:594) | Confirmé |
| 21 | Basse | La ligne de log « Final events after dedup + trim » d'upstream a disparu. | [eventbase-retrieval.js:921](src/features/eventbase/eventbase-retrieval.js:921) | Confirmé |
| 22 | Basse | `npm test` ne lance plus `knip --production`, qu'upstream lance. | [package.json:8](package.json:8) | Confirmé |

### Autres écarts du shim

Tous de gravité basse, tous confirmés par le vérificateur :

- **Signal d'annulation à l'envers du plugin.** Les écritures Qdrant autres que l'insertion reçoivent le signal, et les attentes entre deux essais l'ignorent ; le plugin fait l'inverse sur les deux points. Latent : aujourd'hui seuls l'insertion et les lectures ont des appelants avec signal.
- **Une URL Qdrant sans clé API est refusée (403)**, alors que le plugin se connecte. C'est un choix voulu et testé (commit `7ff1d31b`), mais il rend inutilisable un Qdrant sans clé joint par URL ; l'adresse hôte:port fonctionne sans clé. À décider : garder, ou n'exiger la clé que pour Qdrant Cloud.
- **RRF k=60 envoyé sur Qdrant 1.16+**, là où le plugin laisse la fusion par défaut. Ajouté exprès (`09f43310`), mais `dev_helper.md:99` et `hybrid-backend-comparison.md:292` et `:322` disent le contraire, et le réglage est caché sur Qdrant : un réglage invisible change donc l'ordre des résultats. Corriger la doc, ou afficher le réglage.
- **`PATCH /chunks/:hash/text` sans filtre de tenant supprime le point qu'il vient de réécrire** ([builtin-qdrant.js:982](src/features/vector-backend/builtin-qdrant.js:982)). Latent : aucun appelant n'atteint ce cas aujourd'hui.
- *(Corrigé le 10 déc.)* **Un seul index de payload refusé bloque la collection.** Le plugin journalise et continue. Le vérificateur précise que c'est pire qu'annoncé : tant que Qdrant refuse cet index, chaque insertion et chaque lecture de changements sur la collection échoue ([builtin-qdrant.js:342](src/features/vector-backend/builtin-qdrant.js:342)). Hypothétique sur les versions actuelles de Qdrant.
- *(Corrigé le 10 déc.)* **Les identifiants des clés LoreBase viennent d'un autre hash quand `crypto.subtle` est absent** (contexte non sécurisé). Ne compte que si le même Qdrant est écrit depuis deux contextes différents, ou partagé avec le plugin de VectFox.

Sur le second `throwIfAborted` que j'avais ajouté au shim : l'agent conclut qu'aucun appelant ne traite mal une écriture déjà faite. Pas de régression de ce côté.

### Réfuté

- « La clé Jev unique est envoyée à l'hôte que nomme le profil Jev » : c'est le comportement documenté, pas un défaut.

---

## 4. Documentation à mettre à jour

> **Mise à jour du 7 décembre 2026 : le lot est fait pour le français et l'anglais.** Page LoreBase obsolète supprimée, README à 4.1.11 avec la vue Standard/Advanced, les 10 pages de doc manquantes et l'historique, liens cassés réparés, légende de la capture et « cinq valeurs » corrigées, et les quatre mentions de « Turn off model thinking » (point 19) remplacées par « Reasoning effort ».
>
> **Restent ouverts :** les README japonais, coréen et chinois (non touchés, faute de pouvoir garantir la traduction) et l'image inutilisée de 1,9 Mo (non supprimée sans accord). Les points 21 et 22 de la section 3 ont été corrigés ensuite, le même jour.

| Gravité | Problème | Où |
|---|---|---|
| Moyenne | `Doc/lorebase-choose-entries.md` décrit des « sections épinglées » et des appels de relecture High Accuracy qui n'existent plus. Upstream a supprimé cette page le 28 novembre. Le README y renvoie deux fois. | [lorebase-choose-entries.md](Doc/lorebase-choose-entries.md), `README.md` lignes 444 et 903 |
| Moyenne | Le README dit que VectTauri suit VectFox « jusqu'à 4.0.0 » ; `main` est à 4.1.9. L'historique s'arrête à H0. | `README.md` ligne 3 et tableau Historique |
| Moyenne | Le README ne mentionne pas la vue Standard/Advanced, qui cache 27 réglages qu'il documente (Search memory on each reply, Search pieces, Retrieval timeout, limites de débit, poids de reclassement). | `README.md`, section « L'interface » |
| Basse | Deux liens internes vers « Point VectTauri at it » sont cassés par le renommage (`#point-vectfox-at-it`). | [qdrant-local.md:15](Doc/getting-started/qdrant-local.md:15), [first-setup.md:50](Doc/getting-started/first-setup.md:50) |
| Basse | Le README français ne renvoie vers aucune page « getting-started » et omet 10 pages de doc présentes dans le dépôt (installation, première configuration, FAQ…). | `README.md` ligne 897 |
| Basse | Les README japonais, coréen et chinois ont deux commits de retard et disent encore que le plugin serveur est requis. | `README_JP.md`, `README_KR.md`, `README_ZH.md` |
| Basse | « quatre valeurs » au-dessus d'un tableau de cinq lignes ; une capture de l'éditeur World Info légendée comme les clés LoreBase. | `README.md` ligne 184 |
| Basse | Une image de 1,9 Mo n'est référencée nulle part. | `assets/20260514_163417_vecttauri.jpg` |

---

## 5. Pistes de fonctionnalités tirées de la recherche

Les agents ont d'abord lu `vecttauri-research` (les 8 axes, les 21 leviers, les quatre notes), puis cherché au-delà. Chaque idée est marquée **nouvelle** (absente de tes notes) ou **prolonge** (un axe existant, renforcé ou modifié par des papiers plus récents).

Ce qui reste ouvert dans tes notes et n'est toujours pas dans le code : budget de tokens (levier 16), repli verbatim et `key_quotes` (17), supersession (18), filtre épistémique `witnesses`/`known_by` (axe 5), nœuds arc/saga (21), banc de rappel intégré (20), test A/B du RRF (15), backend hybride Rust embarqué (axe 8).

Deux agents indépendants sont arrivés à la même idée dans deux cas (registre des fils ouverts, audit de l'extraction). C'est un bon signe de solidité.

### A. Gains rapides, sans appel au modèle

| Idée | Ce que voit l'utilisateur | Effort | Par rapport à tes notes |
|---|---|---|---|
| **Étiquettes « actuel / ancien » dans le bloc injecté** *(fait le 9 déc., `1f584c31`)* | Le modèle cesse de traiter un serment rompu ou un ancien lieu comme encore vrai. Simple regroupement et mise en forme. | Petit | Prolonge l'axe 4 : première marche sans schéma ni appel |
| **Remplissage des places par diversité** *(fait le 9 déc., `8809d5d3`)* | Les combats et routines répétés n'occupent plus toutes les places ; un événement rare garde la sienne. | Petit | Prolonge l'axe 1 (dit combien injecter ; ceci dit quoi) |
| **Réutilisation au swipe** *(fait le 9 déc., `b4258326`)* | Un swipe ou une régénération ne relance ni le routeur StoryArc ni le planificateur. | Petit | Nouvelle |
| **Indices de présence** *(fait le 10 déc., branche `feat/presence-hints`)* | Un personnage absent d'une scène n'est plus censé savoir ce qui s'y est dit. Comparaison d'ensembles sur des champs existants. | Petit | Prolonge l'axe 5 : première marche sans nouveau champ |
| ~~**Pré-recherche spéculative**~~ *(écartée le 9 déc.)* | L'embedding et la recherche partent dès que la réponse de l'IA arrive, pas à l'envoi du message suivant. Utile avec un fournisseur d'embedding lent. | Moyen | Nouvelle |
| **Porte de recherche sans modèle** | Les tours ordinaires sautent la recherche profonde ; elle ne part que quand le message le demande. | Moyen | Prolonge l'axe 2 |
| **Rappel associatif (PageRank sur un graphe événements-entités)** | Ramène des événements liés par une personne ou un lieu que la recherche vectorielle a ratés. Preuve faible sur du récit : gain mesuré sur des questions Wikipédia. | Moyen | Prolonge une idée que tes notes avaient écartée |
| **Récence renforcée par l'usage** | Un vieil événement souvent utile ne s'efface pas derrière les récents. Une écriture de payload par réponse. | Moyen | Prolonge la note « memory-architecture » |

### B. Forte valeur, avec des appels au modèle hors du chemin de la réponse

| Idée | Ce que voit l'utilisateur | Effort | Par rapport à tes notes |
|---|---|---|---|
| **Registre des fils ouverts et des promesses** | Les promesses, quêtes et indices plantés ont un cycle de vie (ouvert, tenu, abandonné) et sont rappelés quand la scène s'y prête. Un champ de plus dans l'appel d'extraction existant. Proposée par deux agents. | Moyen | Nouvelle |
| **Story State en correctifs par élément** | La note « état de l'histoire » est modifiée ligne par ligne au lieu d'être réécrite en entier, ce qui évite qu'elle s'appauvrisse au fil des réécritures. Même appel qu'aujourd'hui. | Moyen | Nouvelle |
| **Extraction consciente de la mémoire** | L'extracteur voit les événements proches déjà stockés et n'écrit que ce qui est nouveau ou changé : moins de doublons, donc des places mieux utilisées. | Moyen | Prolonge la note « memory-architecture » |
| **Indices de rappel** | À l'extraction, le modèle écrit aussi les questions auxquelles l'événement répond ; elles sont indexées à côté. Aide quand le joueur évoque un vieux souvenir de façon détournée. | Moyen | Prolonge un chiffre cité dans tes notes, jamais transformé en levier |
| **Moniteur de dérive des personnages** | Détecte qu'un personnage perd sa voix et injecte une note corrective ciblée. Appel après la réponse. | Moyen | Nouvelle |
| **Contrôle de continuité sur la réponse** | Signale, avec la preuve, une réponse qui contredit un fait stocké (l'épée brisée redevenue entière). Le rappel du détecteur est modeste (environ 55 %). | Moyen | Prolonge l'axe 4, côté sortie |
| **Supersession par emplacement** | « Dernière écriture gagne » par sujet et attribut, le modèle n'intervenant que pour les conflits implicites. | Grand | Prolonge l'axe 4 et le levier 18 |
| **Banc de rappel v2** | Questions générées depuis tes propres événements, score par identifiant, et diagnostic de la couche fautive (extraction, recherche, reclassement). Environ 50 appels une fois par chat. | Moyen | Prolonge l'axe 7 et le levier 20 |
| **Audit de l'extraction** | Mesure le taux d'événements inventés et oubliés par modèle d'extraction, et récupère les oublis. Proposée par deux agents. | Moyen | Nouvelle |
| **Détecteur de casse du cache de prompt** | Montre ce qui, d'un tour à l'autre, invalide le préfixe mis en cache et combien ça coûte. Difficile : l'extension ne voit pas tout le prompt final. | Moyen | Prolonge l'axe 2 et le levier 14 |

### C. Chantiers plus lourds

- **Suiveurs d'état paresseux** : une chaîne d'états par sujet (blessures, lieux, possessions), mise à jour seulement quand la scène en a besoin. Prolonge l'axe 4 et Story State.
- **Couche chapitre et saga** construite sur le temps de l'histoire, qui oriente vers les événements sans les remplacer. Prolonge l'axe 6 et le levier 21. Un papier mesure qu'une consolidation agressive fait perdre du rappel : les nœuds doivent router, pas se substituer.
- **Essai d'un modèle d'embedding sur ton propre chat** avant d'en changer. Prolonge la note « performance ».
- **Notes de changement** : mémoires pré-calculées du type « comment ceci a évolué », surtout utiles aux petits modèles locaux.
- **File de maintenance au repos** : dédoublonnage quand l'application est inactive.
- **Fiche d'arc de personnage** dans Entity-Lore : le vérificateur note qu'une partie existe déjà.
- **Horloge de l'histoire** et **requêtes bornées dans le temps** : le vérificateur note que `story-time.js` et les formes `first_time`/`last_time` de StoryArc en font déjà une partie.
- **En-tête de scène sur chaque événement**, **requête « événement hypothétique » (HyDE)**, **passe de tri par le modèle avec verdict « rien de pertinent »**, **fusion hybride par score** : gains moins nets ou coût sur le chemin de la réponse.

### Écartées par le vérificateur

- **Garde-fou statistique pour les jugements par modèle** : réel, mais rien dans le code ne le consommerait aujourd'hui.
- **Extraction par scène plutôt que par tour** : deux chiffres cités étaient faux, et l'économie d'appels s'obtient déjà avec la taille de fenêtre.

### Mises en garde sur les chiffres

Le vérificateur a jugé une dizaine d'idées « surévaluées sur le transfert » : les chiffres des papiers sont exacts, mais mesurés sur des bancs de questions-réponses (LoCoMo, LongMemEval, Wikipédia), pas sur du jeu de rôle long. Aucun de ces gains n'est garanti ici. C'est une raison de plus de construire le banc de rappel avant les idées coûteuses : il permettrait de mesurer chacune sur tes propres chats.

---

## 6. Ordre de travail proposé

1. ~~Corriger le bug 1~~ **(fait)** — (suppression LoreBase dans Qdrant) avec un test : c'est le seul qui laisse des données fausses s'accumuler.
2. ~~Bugs 2 à 4~~ **(fait)** : épingles sur les branches, `skipCache` à l'insertion Qdrant, rejet du shim pendant un gestionnaire bloqué.
3. ~~Lot « caches » (6 à 11)~~ **(fait ; 12 reste ouvert)** — : petits correctifs de même nature, un test chacun.
4. ~~Lot « textes et docs »~~ **(fait, sauf README JP/KR/ZH et image inutilisée)** — (19, section 4) : rapide, visible par les utilisateurs.
5. **Décisions à prendre** : collections retirées (15), boost par mots-clés du shim (20), repli sur le fetch natif (5, à vérifier dans TauriTavern). *Fait le 7 décembre 2026.*
6. **Fonctionnalités** : commencer par le groupe A, puis le registre des fils ouverts et Story State en correctifs ; construire le banc de rappel avant les chantiers du groupe C. *(9 décembre 2026 : pré-recherche spéculative écartée, étiquettes « actuel / ancien », remplissage par diversité et réutilisation au swipe faits ; 10 décembre : indices de présence faits ; hors liste, effacement de la mémoire des routes abandonnées fait.)*

---

## 7. Ce qui n'a pas été vérifié

- Aucun essai dans TauriTavern.
- `builtin-qdrant.js` (1 941 lignes) n'a été lu en entier que par l'agent « parité du shim » ; l'agent « bugs » l'a seulement parcouru.
- Les écarts du shim sont confirmés par lecture du code, pas par un test exécuté.
- Le point 5 dépend du code de TauriTavern, absent de ce dépôt.
