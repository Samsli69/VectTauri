# Effacer la mémoire d'une route abandonnée

Conception courte, 9 décembre 2026.

## Pourquoi

L'utilisateur explore des « routes » : il joue quelques messages dans une direction, puis **supprime ces messages** pour revenir en arrière et repartir ailleurs. Il ne swipe pas et n'utilise pas les branches.

D'après le code (non vérifié par un test à ce jour), EventBase garde les événements extraits des messages supprimés. `capAutoSyncMarker` recule le point de départ de la synchro, mais rien n'efface ces événements : ils ne sont remplacés que lorsque le chat repousse jusqu'aux mêmes positions et que ces fenêtres sont relues (`createWindowReplacement`). Entre-temps, la recherche d'une réponse peut les ramener, et l'IA « se souvient » d'une route annulée. La profondeur de dédoublonnage, qui écarterait les événements au-delà de la fin du chat, vaut 0 par défaut.

## Objectifs

- Quand l'utilisateur supprime des messages **en fin de chat**, les événements tirés de ces messages sont effacés de la collection du chat, avant la réponse suivante.
- Tout ce qui pointe vers eux suit : épingles Core Facts retirées, liens StoryArc vers eux supprimés, caches Core Facts et StoryArc vidés, écouteurs prévenus (`announceEventsRemoved`).

## Hors objectifs

- Une suppression au milieu du chat (pas en fin) : rien n'est effacé ; la relecture normale s'en charge comme aujourd'hui.
- La note Story State, LoreBase et Entity-Lore : non touchés. Story State peut garder un fait de la route abandonnée jusqu'à sa prochaine mise à jour.
- Les collections d'archive et les autres chats : seule la collection en usage du chat ouvert est concernée.
- Annuler un effacement : il est définitif, l'utilisateur l'a choisi.

## Anti-objectifs (ce qui serait un échec même si « ça marche »)

- Effacer la mémoire d'un **résumé** : un résumeur qui remplace des messages (InlineSummary, ou un « Flatten » qui supprime les originaux) raccourcit aussi le chat. Ses événements sont la mémoire du chat et ne doivent jamais partir.
- Effacer quoi que ce soit sur une régénération ou un swipe : la synchro ne lit jamais le dernier échange, donc il n'y a rien à effacer, et un test doit le garantir.

## Approches considérées

- **Filtrer à la recherche** : écarter, au moment de chercher, les événements dont les messages ne sont plus dans le chat. Rien n'est perdu, mais la base garde les événements et chaque lecteur (recherche, Core Facts, StoryArc, Database Browser) doit appliquer le filtre.
- **Effacer à la suppression** — **choisie par l'utilisateur**. La base reste propre et aucun lecteur ne change. Effacement définitif ; il faut distinguer la suppression en fin de chat d'un résumé.

## Conception

1. **Déclencheur.** L'événement `MESSAGE_DELETED` de l'hôte, qui lance déjà une synchro automatique (`src/index.js`). La passe d'effacement tourne dans cette synchro, au même endroit que `capAutoSyncMarker`, avant toute extraction, sur les messages en ordre d'histoire (`storyMessages`).
2. **Coupe en fin de chat.** Soit `L` la longueur de l'histoire après suppression. Les candidats sont les événements stockés dont la fenêtre atteint ou dépasse `L` (`source_window_end >= L`), y compris une fenêtre à cheval sur la coupe.
3. **Garde « c'est bien une coupe en fin ».** On n'efface rien si l'histoire restante ne s'aligne plus sur ce qui a été lu : les événements stockés dont la fenêtre finit avant `L` doivent retrouver leurs messages (`source_message_hashes`, comparés par `isMessageKnown`) à leurs positions dans l'histoire actuelle. Un résumé ou un Flatten décale ou remplace les premiers messages, donc la garde échoue et rien n'est effacé ; une ligne de log le dit.
4. **Effacement.** Supprimer les candidats (`deleteVectorItems`), puis réutiliser le nettoyage du remplacement de fenêtres avec « aucun remplaçant » : `announceEventsRemoved`, `invalidateCoreFactsCache`, `invalidateStoryEventsCache`, retrait des épingles, et liens StoryArc vers ces événements supprimés (`linksMovedToReplacements` avec `null`).
5. **Relecture des messages restants.** Une fenêtre à cheval sur la coupe contient aussi des messages qui restent dans le chat. Ses fenêtres effacées sortent donc du registre des fenêtres lues (et des fenêtres inachevées), et le point de départ de la synchro recule en conséquence, pour que la synchro suivante relise ces messages au lieu de les croire déjà lus.
6. **Ce que voit l'utilisateur.** Une ligne Lifecycle dans la console (« Removed N event(s) of deleted messages … »). Pas de toast ni de réglage.

## Choix laissés au constructeur (marqués comme mes choix)

- La pointe de vectorisation après effacement : la ramener à `L` ou la laisser, tant que les messages d'une fenêtre à cheval et les nouvelles fenêtres aux positions ≥ `L` sont bien lus et qu'aucun test existant ne casse.
- Où exactement factoriser le nettoyage partagé avec `createWindowReplacement`.
- Si la garde de l'étape 3 vérifie toutes les fenêtres avant `L` ou seulement les dernières, pourvu que les deux cas de résumé de `tests/eventbase-shorter-chat.test.js` n'effacent rien.

## Vérification attendue

- Un test qui reproduit le scénario (route de plusieurs messages lue par la synchro, puis suppression en fin) et échoue avant la correction.
- Les deux cas de résumé de `eventbase-shorter-chat.test.js` : aucun événement effacé.
- Une régénération : aucun événement effacé.
- Une fenêtre à cheval sur la coupe : ses messages restants sont relus à la synchro suivante.
- Un événement épinglé et un lien StoryArc vers un événement effacé : épingle retirée, lien supprimé.
- `npm test` passe en entier.
