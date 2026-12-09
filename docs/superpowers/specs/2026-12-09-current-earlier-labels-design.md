# Étiquettes « actuel / ancien » dans le bloc de mémoire

Conception courte, 9 décembre 2026. Idée 2 de `RAPPORT-AUDIT-annexe-idees.md`, groupe A du rapport d'audit.

## Pourquoi

Le bloc injecté présente les événements retrouvés du plus ancien au plus récent, sans dire qu'un fait a été remplacé. Le modèle traite alors un serment rompu, un ancien lieu ou une relation passée comme encore vrais : c'est le défaut de mémoire le plus visible sur les longs chats. Le cas le plus dangereux est celui où **seul le vieux fait** est retrouvé, et pas celui qui le remplace.

## Objectifs

- Un événement retrouvé dont le sujet a connu un événement plus récent dans la mémoire du chat est marqué « a changé depuis le msg N », même si l'événement plus récent n'est pas dans le bloc.
- Aucun appel au modèle, aucune relecture de la collection au moment de la réponse : quelques millisecondes.

## Hors objectifs

- Ajouter au bloc l'événement plus récent : le classement de la recherche ne change pas.
- Décider à l'extraction ce qu'un événement remplace (supersession, levier 18) : plus tard ; ces étiquettes pourront alors lire ce champ.
- Le bloc Core Facts (des faits épinglés « toujours vrais ») et le bloc du Summarizer : non touchés.
- Fusionner les alias de noms : un personnage écrit sous deux noms compte comme deux sujets.

## Anti-objectifs

- Retirer ou déclasser un événement marqué ancien : il reste, seule l'étiquette s'ajoute.
- Une formulation affirmative qui ferait passer un mauvais appariement pour un fait : le texte reste prudent (« may have changed since »).
- Ralentir la réponse par une lecture de la collection.

## Approches considérées

1. **Dans le bloc seulement** : rien ne coûte, mais le vieux fait retrouvé seul passe à travers.
2. **Bloc + collection, via le cache de StoryArc** : le cache est vidé à chaque écriture, donc une lecture complète de la collection à presque chaque réponse.
3. **Bloc + collection, via un index des sujets en mémoire** — **choisie**. L'index est construit à partir de la lecture complète que la synchro fait déjà une fois par chargement de page (`loadEventWindows`), puis tenu à jour à chaque ajout et effacement d'événements. Au moment de la réponse, une consultation par événement.

## Conception

1. **Clés de sujet.** Seuls les types qui décrivent un état qui change ont une clé ; les autres ne sont jamais étiquetés. Les noms sont comparés en minuscules, espaces rognés, triés.
   - `relationship_change`, `promise_or_oath`, `betrayal` → famille « lien » + l'ensemble des personnages.
   - `location_change`, `travel` → famille « lieu » + l'ensemble des personnages.
   - `character_state_change`, `death` → famille « état » + l'ensemble des personnages.
   - `faction_change` → famille « allégeance » + l'ensemble des personnages.
   - `item_acquired`, `item_lost` → famille « objet » + chaque objet de `items` (une clé par objet).
   Un événement sans personnage (ou sans objet pour la famille objet) n'a pas de clé.
2. **Index.** Par collection : clé → position la plus récente (`source_window_end`) et l'identifiant de l'événement qui la porte, avec assez pour retirer un événement effacé (par exemple clé → positions par `event_id`). Construit dans la lecture de `loadEventWindows`, mis à jour dans `insertEvents` et sur chaque effacement annoncé (`announceEventsRemoved`), vidé quand la collection est vidée, supprimée ou importée. Tant qu'il n'est pas construit (synchro automatique éteinte, page tout juste chargée), seules les comparaisons à l'intérieur du bloc comptent.
3. **Étiquette.** Au moment de formater le bloc (`eventbase-workflow.js`, avant `formatEventsForInjectionDetailed` et `formatStoryArcForInjection`), pour chaque événement du bloc : si une de ses clés a, dans l'index ou dans le bloc, une position plus récente que la sienne, il reçoit « may have changed since msg N », N étant cette position la plus récente, dans la numérotation que le bloc affiche. Les comparaisons se font seulement à l'intérieur d'une même collection (les archives ne se mélangent pas).
4. **Affichage.** Format dense : une ligne `changed_since: msg N (may be outdated)`. JSON : un champ `changed_since`. Résumé seul et lignes StoryArc : la même mention en fin de ligne. Une phrase s'ajoute à l'en-tête du bloc, seulement s'il y a au moins une étiquette, pour dire ce qu'elle signifie. Le texte est en anglais, comme le reste du bloc.
5. **Réglage.** Un interrupteur « Mark outdated events » dans la vue Advanced de la page EventBase, activé par défaut (`eventbase_version_labels`).

## Choix laissés au constructeur (marqués comme les miens)

- La structure exacte de l'index, tant qu'un ajout et un effacement coûtent peu et que la consultation est en temps constant par clé.
- Le texte exact de l'en-tête et des mentions, dans le ton des en-têtes existants.
- L'emplacement du module (un fichier pur pour les clés et la décision, un autre pour l'index, de préférence).

## Vérification attendue

- Un vieux serment retrouvé seul, avec une trahison plus récente des mêmes personnages dans la collection : marqué « changed since msg N ».
- Deux faits de familles différentes sur les mêmes personnages (un combat et une relation) : rien n'est marqué.
- Un événement effacé (route abandonnée) ne marque plus rien comme ancien.
- Interrupteur éteint : le bloc est identique à aujourd'hui.
- Index pas encore construit : seules les comparaisons dans le bloc comptent, sans erreur.
- `npm test` passe en entier.
