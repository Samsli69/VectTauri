# Où en étions-nous ? — design

Date : 2026-12-22. Statut : approche approuvée dans la conversation.

## Intention

À la reprise d'un long jeu de rôle, le joueur voit ce dont la mémoire se souvient, et pendant le jeu combien de
souvenirs ont servi à la dernière réponse. VectTauri reste une mémoire : ce n'est pas un suivi d'état du monde
(inventaire, stats, quêtes), qui est le rôle d'extensions comme MVU.

## Ce que le joueur voit

**1. Dialogue « Où en étions-nous ? »**, ouvert par une nouvelle ligne du menu baguette, sous la ligne VectFox
(à côté de *Menu* et *Last reply's lore*) :

- **Derniers événements** : les 10 plus récents de la collection active, vérifiés sur la branche courante, du plus
  ancien au plus récent, avec numéro de message et date d'histoire quand elle existe.
- **Fils en suspens** : les fils ouverts sans résolution enregistrée sur la branche (12 au plus).
- **Situation actuelle** : la note Story State, affichée seulement si Story State est activé et la note non vide.

Sans collection, ou sans événement, le dialogue le dit en une phrase.

**2. Reçu de mémoire** : sous la dernière réponse du personnage, « N souvenirs utilisés ». Un clic ouvre
*Last retrieval*. Le compte est celui du bloc réellement injecté. La trace vivant en mémoire de page, le reçu
n'existe que pour la dernière réponse et disparaît au rechargement ou au changement de chat. Rien n'est écrit dans
le chat ni dans le prompt.

## Non-objectifs

- Aucun appel de modèle ni d'embedding ; aucune écriture de données.
- Pas de résumé rédigé, pas d'état du monde, pas d'ouverture automatique à l'ouverture d'un chat.
- Pas de correction de souvenir (changement ultérieur).

## Contraintes

- Réutiliser `collectionInUse`, `listStoryEvents`, `branchCheck`, `ThreadIndex`, `getStoryStateText`,
  `getLastRetrievalTrace`, `openRetrievalInspector`, `addWandMenuRow`.
- Isolation stricte des branches : ne montrer que ce que le rappel aurait le droit de montrer.
- Textes d'interface en anglais, traduits dans `rp-locale.js` ; titre anglais « Where were we? ».
- Un chat changé pendant la lecture n'affiche rien de l'ancien chat.

## Approches

1. **Dialogue depuis le menu baguette** (retenue) : visible depuis le chat, rien ne s'impose au joueur.
2. Section dans *Review story* : moins de code, mais enfoui dans Diagnostics.
3. Fenêtre automatique à l'ouverture d'un chat : impossible à manquer, mais intrusive.

## Laissé à l'implémentation

Découpage des modules (un cœur pur testé, un dialogue), mise en page du dialogue, accroche DOM du reçu.
