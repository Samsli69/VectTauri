# Vérification du suivi RP dans VectTauri

## Environnement

Le 13 décembre 2026, la copie installée dans TauriTavern Canary Linux `20261210-1` et le dépôt de travail avaient le même commit de départ `b84dcaeb`. Le développement et les tests ont eu lieu dans le dépôt. Aucun fichier de l’installation ni aucune conversation réelle n’a été modifié. Les tests navigateur utilisent des messages synthétiques et des réponses simulées pour les embeddings et le décompte de l’hôte.

## Résultats reproductibles

| Essai | Résultat observé |
|---|---|
| `npm run test:rp:webkit` et `npm run test:rp:chromium` | 640 messages, 160 événements candidats, 29 retenus, 10 456 octets dans EventBase sur les deux moteurs. |
| Fenêtre simulée de 65 536 tokens | Avec 4 096 réservés à la réponse et 58 000 déclarés en entrée, la marge est de 3 440. Le simulateur vérifie que la réserve ne se déduit qu’une fois. |
| `npm run test:rp:long` | À 5 000 messages, sept requêtes cumulées donnent 6 souvenirs ciblés sur 7 en configuration de référence et 7 sur 7 avec les options de rappel. La variante avec budget partagé utilise 8 904 octets contre 10 554 pour la variante sans partage. |

La simulation 64k contrôle aussi les scènes de groupe et de retrouvailles, le sens de la confiance, le public d’une révélation, une perte d’objet, une promesse et la ligne World Info associée à un vecteur simulé. Le scénario long reprend le [protocole de la phase 3](benchmark-rp-phase3.md). Ces chiffres mesurent le contenu préparé, sans évaluer la qualité littéraire d’une réponse de modèle.

## Choix et limites

- **Pertinence sémantique.** La comparaison ignore les fragments trop longs, les balises et les passages identiques. Une proximité de vecteurs déclenche une suggestion de vérification. La réduction automatique reste limitée aux copies vérifiées dans les messages système.
- **Relations et connaissances.** Les indices sont bornés à quatre événements supplémentaires par bloc. Les relations observées restent directionnelles. Une croyance, un récit rapporté ou une ancienne variante ne peut servir de preuve pour un nouvel indice. Aucun profil de personnage n’est réécrit automatiquement.
- **Chronologie.** La lecture à la demande peut charger la collection entière. La revue retient les 100 événements les plus récents dont les messages correspondent à la branche active. Les anciens enregistrements sans empreintes restent exclus. Une date antérieure déclenche un contrôle de flashback. Le canon exploitable se limite au texte World Info disponible.
- **Fils narratifs.** Le rapprochement des ouvertures et clôtures utilise les libellés normalisés. Un résultat et une cause identiques suggèrent une conséquence possible. Une résolution hors de la plage examinée peut manquer.
- **Coût et mémoire.** Les analyses restent à la demande. Les 20 relevés de consommation sont numériques. Les extraits de la dernière réponse restent en mémoire pour le comptage et la comparaison. L’estimation des économies de contexte utilise trois octets UTF-8 par token.

## Vérification en conditions réelles encore ouverte

Dans une installation qui inclut ces modifications, un essai de bout en bout doit contrôler les nombres du tokenizer configuré, la présence de World Info dans le rapport et les effets d’une variation de réponse. Une comparaison avec un fournisseur réel dépend de son modèle et doit être déclenchée explicitement. Les deux contrôles statiques qui nécessitent les sources de SillyTavern ne disposent pas de ces sources dans cet environnement.
