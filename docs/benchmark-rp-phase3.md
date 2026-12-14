# Continuité RP et budget partagé dans TauriTavern

Dans **ChatHistory → Advanced**, activer **Shared memory budget** pour réserver aux souvenirs environ 15 % du contexte. Cette option est désactivée par défaut. Elle ne demande aucun appel supplémentaire au modèle.

Le calcul réserve la place des blocs LoreBase préparés, des faits épinglés, de Story State, du récapitulatif et de l’habillage du prompt. Seuls les résultats ordinaires d’EventBase sont réduits. Si le budget adaptatif est aussi activé, la plus petite des deux enveloppes s’applique. Le calcul conserve le premier souvenir restant et laisse les chaînes StoryArc intactes. Les blocs protégés peuvent donc dépasser la cible.

La déduplication utilise les identifiants des événements effectivement inclus dans le récapitulatif ou les faits épinglés de la même collection. Les annotations de connaissance, d’état et de fil justifient la conservation du souvenir. Aucune fusion sémantique entre des entrées différentes.

## Reproduire les mesures

Exécuter `npm run test:rp:long`. Les historiques fictifs comportent 100, 500, 1 000, 2 500, 5 000 et 12 000 messages. Les sept scénarios couvrent un secret, une réconciliation, une blessure, un transfert de clé, une promesse, un mariage annulé dans une autre variante et un mensonge. Chaque recherche est répétée trois fois pour contrôler la stabilité. Les répétitions ne gonflent pas les scores.

| Configuration | Souvenirs ciblés sur 35 | Indices attendus sur 35 | Octets EventBase à 5 000 messages, sept requêtes cumulées |
|---|---:|---:|---:|
| Référence du test | 30 | 10 | 10 147 |
| État, rappel des fils et budget adaptatif | 35 | 35 | 10 554 |
| Même configuration avec budget partagé | 35 | 35 | 8 904 |

Le test utilise Compact JSON, trois résultats, un contexte de 8 192 tokens et, dans le dernier cas, une réservation simulée de 2 300 octets par réponse pour les autres blocs. La recherche locale BM25 remplace le fournisseur vectoriel. Le classement et le formatage utilisent le code de l’extension. Les indices correspondent à des champs attendus dans le prompt. Les options activent précisément certains de ces champs.

Le gain de 15,6 % concerne uniquement les octets EventBase par rapport à la deuxième ligne. Le ratio de trois octets par token est approximatif. L’analyse World Info peut modifier le lore après préparation. L’aperçu de recherche et l’API publique ne connaissent pas encore les autres blocs de la réponse. Les tests ne mesurent ni la facture réelle, ni la qualité du texte généré, ni la latence du pont natif de TauriTavern.

## Vérification à 12 000 messages

Sur le scénario synthétique à 12 000 messages, les sept requêtes cumulées retrouvent six souvenirs ciblés dans la configuration de référence et sept avec les options de rappel. La variante avec budget partagé prépare 8 918 octets contre 10 574 avec le rappel seul. Le tableau de `npm run test:rp:long` affiche les durées locales de préparation d’index et le 95e percentile des recherches.

Le test de comptage dans `tests/eventbase-message-hash.test.js` vérifie séparément un historique de 12 000 messages après correction du texte, changement de locuteur et restauration d’une variante. Les empreintes restent en cache tant que le texte et le nom correspondent. Les clés faibles permettent de libérer les entrées quand les messages quittent la mémoire.
