# Audit RP du 14 décembre 2026

Périmètre étudié sur main à cb78c137 avec les changements locaux de Story State et des réglages. Les reproductions utilisent des messages synthétiques et les fonctions du projet. Les résultats décrivent les blocs préparés pour le modèle, sans prédire sa réponse.

## 1. Priorité haute — Souvenir postérieur au retour en arrière

Extraire un événement au message 11 à l’instant 100, puis relire le message 2 à l’instant 200. Réduire le chat à 10 messages. Le nettoyage retire zéro événement. En mode normal, si la recherche renvoie le souvenir 11, il entre encore dans le bloc mémoire.

Le filtre compare les dates de lecture dans src/features/eventbase/eventbase-deleted-messages-core.js (lignes 90–101). Le curseur est ensuite ramené à la longueur du chat dans eventbase-store.js (760–763). Écarter du rappel les événements douteux du chat actif en attendant leur vérification. Conserver la protection contre les suppressions injustifiées après résumé.

## 2. Priorité haute — Note valide écartée par une extraction tardive

Créer une note manuelle sur un chat de huit messages. Terminer ensuite une extraction lancée sur les six premiers avec une limite de quatre messages et une fenêtre traitée. Même sans suppression, la note passe dans excludedText. Le texte reste récupérable. Une modification dans la fin non traitée reproduit aussi le problème.

Dans src/features/vecttauri/story-state.js (305–310, 645 et 966–967), utiliser le préfixe traité pour valider la tâche et le chat actuel pour valider les notes.

## 3. Priorité moyenne — Indication incomplète des personnes au courant

En DenseText avec les indications d’état activées et sans information de présence, injecter cinq événements privés vérifiés impliquant Ana et Bo, connus uniquement d’Ana. Les cinq textes apparaissent avec quatre mentions explicites des personnes informées. Sans state_basis, même un seul événement peut perdre cette mention. Le narrateur peut légitimement voir le texte. Le risque concerne l’attribution des connaissances aux personnages.

Rendre la mention indépendante du plafond de quatre indices dans src/features/eventbase/eventbase-memory-block.js (44) et du filtre de src/shared/rp-social.js (172). La conserver dans le format de base de src/shared/eventbase-injection-core.js (61–89).

## 4. Priorité moyenne — Doublon avec le récapitulatif

Placer un événement public vérifié dans shared.recapIds, sans autre indication d’état. EventBase ajoute zéro copie avec Memory tiers désactivé et une copie avec cette option activée. Dans src/features/eventbase/eventbase-memory-block.js (55 et 87), distinguer les étiquettes de classement des informations nouvelles qui justifient une seconde inclusion.

## 5. Priorité moyenne — Jour de rappel différent du jour local

Une date source 2026-03-10T00:30:00+02:00 devient 2026-03-09T22:30:00.000Z. La recherche du 10 mars échoue et celle du 9 réussit. La conversion UTC est correcte. Si le RP suit le calendrier local, conserver aussi le jour source pour la recherche dans src/features/eventbase/eventbase-schema.js (188) et eventbase-scene-recall.js (51).

## Vérifications et limites

- Second passage de npm test avec 5 406 réussites et 6 tests ignorés. Au premier passage, tests/search-requests-carry-signal.test.js (243) a observé deux appels hybrid-query pour au moins trois attendus. Les neuf tests du fichier passent isolément. Cause intermittente à déterminer.
- Simulations Chromium et WebKitGTK réussies avec 640 messages et un contexte 64k. Six tests longs réussis sur 12 000 messages.
- Pas de session réelle TauriTavern ni d’appel payant. Les observations ciblées sont des reproductions temporaires à transformer en tests de régression lors des corrections.

## Correctifs et contre-vérification du 14 décembre

Les cinq observations ci-dessus décrivent l’état avant correction. Les cas de régression sont désormais dans tests/eventbase-memory-block.test.js et tests/story-state.test.js.

- EventBase écarte au rappel les fenêtres dont la fin a disparu. StoryArc écarte la chaîne entière si elle dépend d’une telle fenêtre. Les enregistrements restent en base pour éviter une suppression irréversible après un résumé. Le contrôle après repousse du chat dépend de la présence des empreintes et de read_started_at. Un texte identique à un autre message peut rester ambigu.
- Story State vérifie les notes sur le chat actif et conserve la portée des modifications manuelles. Un sixième cas a été identifié dans la file d’attente. Si le joueur modifie le tour 6 pendant une reconstruction des trois premiers tours, une mise à jour déjà en attente sur les six anciens tours doit être rejetée avant le prochain appel. Le test vérifie un seul appel au total.
- Le formatage ordinaire conserve les destinataires des secrets indépendamment du quota d’indices. Les étiquettes de classement sont appliquées après déduplication.
- Les nouvelles dates dont le jour change pendant la conversion UTC gardent aussi la valeur source pour le rappel. Une ancienne date uniquement en UTC ne permet pas de retrouver son fuseau initial.
- Après correction, npm test a réussi avec 5 413 tests passés et 6 ignorés. Les six tests longs et les deux simulations navigateur sont passés. L’échec intermittent StoryArc du premier audit ne s’est pas reproduit pendant ces vérifications. Sa cause reste inconnue.
