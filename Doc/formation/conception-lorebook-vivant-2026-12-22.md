# Lorebook vivant — conception (22/12/2026)

**But.** Chaque entrée de lorebook utilisée dans une partie suit l'histoire, sans retouche à la main et sans modifier le lorebook d'origine.

## Décisions du propriétaire

- La mise à jour vaut **pour cette partie seulement** ; le lorebook d'origine n'est jamais écrit.
- **Jamais d'entrée pour le persona** : une entrée qui parle de lui n'est pas suivie.
- Chaque changement est visible, justifié et annulable. Il s'applique tout seul, sans demander (décision du 23/12) ; demander d'abord reste une option.

## Approches

| Approche | Pour | Contre |
|---|---|---|
| **Texte à jour glissé dans la copie que l'hôte envoie à l'IA** (retenue) | Rien à dupliquer ; marche avec ou sans LoreBase ; suit les branches | Le texte à jour se lit dans VectTauri, pas dans l'éditeur World Info |
| Second lorebook propre à la partie | Visible dans l'hôte | Clés, vecteurs et sélections en double ; originaux à couper par chat ; ne revient pas en arrière dans une branche |
| Modifier l'entrée d'origine | Le plus simple | Contraire à la décision : toutes les parties changent |

## Fonctionnement

1. Après une lecture EventBase, VectTauri compte pour chaque entrée les nouveaux événements qui la nomment (titre, mots-clés simples).
2. À partir de **Check every** (10 par défaut), le modèle de LoreBase reçoit l'entrée et ces événements, et répond par des **retouches** (« remplacer ce passage par celui-ci »), chacune appuyée sur des événements. Un appel par entrée, cinq entrées au plus par passage automatique.
3. Une retouche dont le passage n'existe pas exactement une fois, sans événement valable, ou qui ajoute du code, fait refuser **toute** la réponse.
4. La version est appliquée aussitôt ; la carte montre avant, après et la raison, et permet de l'annuler. Avec **Ask before each update**, elle attend Accept ou Reject.
5. À `WORLDINFO_ENTRIES_LOADED`, le texte de la copie est remplacé avant que LoreBase n'arme l'envoi.

## Garanties

- **Stockage** : métadonnées du chat (`vecttauri_living_lore`), donc dans le fichier du chat et copiées dans une branche.
- **Branche ou messages supprimés** : chaque version retient le dernier message dont elle dépend, elle-même ou la version qu'elle prolonge. Ce message absent, la version ne s'applique plus, et une version antérieure ou l'original reprend.
- **Original modifié par l'utilisateur** : empreinte différente, donc l'original est envoyé et l'entrée est relue depuis le début.
- **LoreBase** : clés et vecteurs viennent toujours de l'original. Seul le calcul du budget lit le texte à jour.
- **Refus ou « rien à changer »** : les événements lus le restent, donc la même proposition ne revient pas.
- **Événements d'anciens messages lus tard** : annoncés au modèle comme du passé, pour ne pas défaire un état plus récent.
- **Clic de l'utilisateur** : il vaut pour ce que la ligne montrait, dans son chat ; sinon il est refusé avec la raison.
- **Changement de chat** : identité du chat revérifiée juste avant chaque écriture.

## Hors de cette version

Création de fiches pour les lieux et factions sans entrée, retouche manuelle du texte à jour, API publique, suivi d'un lorebook renommé. Les fiches d'Entity-Lore gardent leur propre rattrapage.
