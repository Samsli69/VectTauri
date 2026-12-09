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
- Effacer quoi que ce soit sur une régénération ou un swipe du tour que la synchro automatique retient : elle ne lit jamais le dernier échange, donc il n'y a rien à effacer, et un test doit le garantir. Après un Vectorize Content manuel qui a lu le dernier message, une régénération supprime vraiment la réponse lue : les événements de cette dernière fenêtre partent, et c'est voulu.

## Approches considérées

- **Filtrer à la recherche** : écarter, au moment de chercher, les événements dont les messages ne sont plus dans le chat. Rien n'est perdu, mais la base garde les événements et chaque lecteur (recherche, Core Facts, StoryArc, Database Browser) doit appliquer le filtre.
- **Effacer à la suppression** — **choisie par l'utilisateur**. La base reste propre et aucun lecteur ne change. Effacement définitif ; il faut distinguer la suppression en fin de chat d'un résumé.

## Conception

1. **Déclencheur.** L'événement `MESSAGE_DELETED` de l'hôte, qui lance déjà une synchro automatique (`src/index.js`). La passe d'effacement tourne dans cette synchro, au même endroit que `capAutoSyncMarker`, avant toute extraction, sur les messages en ordre d'histoire (`storyMessages`).
2. **Coupe en fin de chat.** Soit `L` la longueur de l'histoire après suppression. Les candidats sont les événements stockés dont la fenêtre atteint ou dépasse `L` (`source_window_end >= L`), y compris une fenêtre à cheval sur la coupe.
3. **Gardes « c'est bien une coupe en fin ».** Chaque candidat est jugé sur ses messages (`source_message_hashes`, avec tous les hashes de chaque message de l'histoire), sous les conditions suivantes :
   - **Garde G.** La dernière fenêtre gardée (les événements dont `source_window_end` est le plus grand sous `L`) doit avoir au moins un événement dont tous les messages sont à leur place dans l'histoire actuelle. Si aucun événement ne finit avant `L`, ou si G échoue, la vérification est refusée : rien n'est effacé. Une suppression au milieu, ou un résumé ou un Flatten mis en tête du chat, décale les messages, donc G échoue.
   - **Règle par candidat (a)+(b).** Un candidat n'est effacé que si (a) chacun de ses messages placé avant `L` (`source_window_start + i < L`) est celui que l'histoire tient à cette position, et (b) chacun de ses messages placé à `L` ou après ne figure plus nulle part dans l'histoire. Après un Flatten, les événements stockés aux anciennes positions gardent leurs messages dans le chat et échouent à (b) ; ceux d'une route jouée ensuite aux nouvelles positions partent quand elle est supprimée.
   - **Règle du temps.** Un candidat qui passe (a)+(b) n'est effacé que si son `read_started_at` (début de l'appel d'extraction qui a lu sa fenêtre, pris avant l'envoi de l'appel) est un nombre au moins égal au plus récent de ceux des événements de la dernière fenêtre gardée qui tiennent leur place (garde G), chacun lu comme `read_started_at ?? extractionTimeOf(event)`. Les fenêtres d'un même passage démarrent dans l'ordre de leurs messages et les synchros se suivent, donc une route est lue après la fenêtre qu'elle suit ; les événements de messages résumés ont été lus avant le résumé, donc avant toute fenêtre lue aux nouvelles positions, et restent même entièrement au-delà de la coupe. Un candidat sans `read_started_at` (stocké avant ce champ) reste ; ce n'est pas un refus.
   - **Refus « l'histoire a bougé à la coupe ».** Si un candidat passe (b) mais échoue à (a), ses messages d'après la coupe ont disparu alors que ceux d'avant ont bougé : c'est un résumé mis à la place des derniers messages. Toute la vérification est refusée.

   Un refus ne change rien : ni le registre des fenêtres lues, ni la pointe, ni le point de départ de la synchro ; une ligne de log (verbose) le dit. Il n'est pas refait tant que la pointe et la longueur du chat restent les mêmes.

4. **Effacement.** Supprimer les candidats (`deleteVectorItems`), puis réutiliser le nettoyage du remplacement de fenêtres avec « aucun remplaçant » : `announceEventsRemoved`, `invalidateCoreFactsCache`, `invalidateStoryEventsCache`, retrait des épingles, et liens StoryArc vers ces événements supprimés (`linksMovedToReplacements` avec `null`).
5. **Relecture des messages restants.** Une fenêtre à cheval sur la coupe contient aussi des messages qui restent dans le chat. Ses fenêtres effacées sortent donc du registre des fenêtres lues (et des fenêtres inachevées), et le point de départ de la synchro recule en conséquence, pour que la synchro suivante relise ces messages au lieu de les croire déjà lus.
6. **Ce que voit l'utilisateur.** Une ligne Lifecycle dans la console (« Removed N event(s) of deleted messages … »). Pas de toast ni de réglage.

## Choix laissés au constructeur (marqués comme mes choix)

- La pointe de vectorisation : après toute vérification non refusée, elle revient à `L`, ou au premier message de la fenêtre effacée la plus tôt quand il est avant `L`, que quelque chose ait été effacé ou non. La vérification ne se refait donc que lorsque le chat redevient plus court que la pointe ; une lecture de la collection ou un effacement qui échoue laisse tout en l'état et la synchro suivante réessaie. Le point de départ de la synchro automatique recule lui aussi au premier message de la fenêtre effacée la plus tôt, pour qu'une fenêtre à cheval plus large que celles de la synchro soit relue en entier.
- Où exactement factoriser le nettoyage partagé avec `createWindowReplacement`.

## Vérification attendue

- Un test qui reproduit le scénario (route de plusieurs messages lue par la synchro, puis suppression en fin) et échoue avant la correction.
- Les deux cas de résumé de `eventbase-shorter-chat.test.js` : aucun événement effacé.
- Une régénération du tour que la synchro automatique retient : aucun événement effacé.
- Un Flatten puis la suppression du dernier tour, quand les événements des messages résumés sont entièrement au-delà de la coupe : ils restent, seule la route part.
- Deux fenêtres d'un même passage dont les réponses reviennent dans le désordre : la route est quand même effacée.
- Un Flatten puis une suppression en fin (seule la route jouée après le Flatten part), un Flatten sans suppression sur des fenêtres plus larges que celles de la synchro, un Flatten de la plus grande partie du chat, et un résumé à la place des derniers messages : aucun événement d'un résumé effacé.
- Une fenêtre à cheval sur la coupe : ses messages restants sont relus à la synchro suivante.
- Un événement épinglé et un lien StoryArc vers un événement effacé : épingle retirée, lien supprimé.
- `npm test` passe en entier.
