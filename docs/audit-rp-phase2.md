# Audit fonctionnel RP de VectTauri · Phase 2

État local basé sur `a571df10`, avec les changements de phase 2 non commités. Avant correction, les 253 tests de `npm run test:rp` passent. Les quatre cas ci-dessous ont été reproduits séparément dans Node avec les modules de production et des données fictives. Aucune conversation TauriTavern réelle n'a été lue. La durée de la désynchronisation en usage réel reste inconnue.

## 1. Une révélation abandonnée retire l’avertissement de confidentialité

**Priorité haute.** Dans `src/features/eventbase/eventbase-memory-block.js:19–26`, la recherche des personnes informées consulte l’index sans vérifier les messages de la variante active. Dans `eventbase-threads-core.js:68–76`, une révélation est admise selon son libellé et sa position.

**Reproduction.** Indexer un secret nommé « Secret du roi » au message 0. Ana sait, Cy est seulement mentionné. Cy parle dans la scène actuelle. Indexer ensuite une révélation à Cy au message 1, empreinte 2. Remplacer ce message par une variante d’empreinte 99, puis rappeler le premier événement avant la mise à jour de l’index. La ligne `not_present: Cy (may not know this)` disparaît. Retirer le second événement de l’index rétablit l’avertissement.

**Critère de correction.** Conserver l’avertissement si le message de révélation a changé ou a disparu. Le lever quand la révélation est vérifiée. Le test porte sur le prompt envoyé au narrateur, pas sur une divulgation observée dans la réponse.

## 2. Une résolution retirée reste effective

**Priorité haute.** Dans la même reproduction, renseigner `resolved_threads` sur le second événement avec le libellé du premier. Le prompt dit `Resolved at msg 1` alors que le message actif ne correspond plus. Dans `eventbase-threads-core.js:60–65,89–95`, la première résolution ultérieure l’emporte sans vérification de sa source. Le rappel proactif consulte également cet état avant de vérifier l’événement initial.

**Critère de correction.** Vérifier les sources des résolutions et des révélations avec le même mécanisme que le rappel par date. Ignorer les résolutions invalidées, y compris si une autre résolution valide existe plus tard. Tester aussi la suppression et le rétablissement de la variante.

## 3. Un état vérifié reçoit tout de même un avertissement obsolète

**Priorité moyenne.** Indexer deux événements `character_state_change` concernant Ana, blessée au message 0 puis guérie au message 1. Remplacer le second message comme ci-dessus. Avec `eventbase_state_hints` actif, la guérison est correctement écartée, mais `changed_since: msg 1 (may be outdated)` reste présent. Les deux indications reposent sur des contrôles différents dans `eventbase-memory-block.js:14–18,27–29`.

**Critère de correction.** Aligner la validation des positions sur celle des détails d’état. Tester un changement valide antérieur suivi d’un changement annulé.

## 4. Le budget peut évincer un souvenir court inutilement

**Priorité moyenne.** Avec DenseText, contexte 8 192 et budget adaptatif, utiliser trois événements classés, de textes « best », « small » et 8 000 lettres a. Le dernier est réservé par le rappel de fil. Seul le premier est retenu (621 caractères). Sans le troisième, les deux premiers tiennent ensemble (866 caractères). Dans `eventbase-memory-block.js:49–69`, chaque essai d’au moins deux événements impose le souvenir réservé.

**Critère de correction.** Si le duo premier résultat et rappel réservé dépasse la cible, réessayer avec le classement ordinaire. Vérifier les identifiants du prompt et de l’aperçu ainsi que les avertissements associés.

## Corrections et audit élargi

Les quatre reproductions ont échoué avant correction puis réussi dans `tests/rp-replay.test.js`. Les contrôles utilisent les messages originaux en ordre narratif. La vérification est partagée pendant le formatage et renouvelée à la lecture suivante. Une preuve absente ou non vérifiable ne peut plus justifier une révélation, une résolution ou une évolution de l’état dans la conversation active. Les anciens événements sans empreintes peuvent donc perdre ces indications. Le budget réessaie le classement normal si la paire réservée ne tient pas.

### Performances

Le premier correctif vérifiait les empreintes en parcourant les événements dans leur ordre d’insertion. Le code commence désormais par la position la plus récente, conserve les égalités, puis cherche une preuve plus ancienne si nécessaire. Essai local sous Node avec 5 000 événements de changement d’état pour Ana, un message de 80 répétitions de « Alors » suivi de son numéro par événement, dix premiers souvenirs formatés, douze répétitions, septième valeur après tri. Sans les indices d’état, 27,64 ms puis 0,95 ms. Avec les indices, 26,26 ms puis 0,93 ms. Ces mesures concernent le formatage seul, hors construction de l’index, recherche et génération.

### Coûts et concurrence

- `llm-provider-call.js`, `llm-call-report.js` et `lorebase-jev.js` comptent les appels envoyés et les données de consommation effectivement reçues. Les tokens en cache et de raisonnement ne sont pas ajoutés une deuxième fois au total. Les montants manquants restent inconnus. Le panneau affiche une session en mémoire. Aucun rapprochement avec une facture réelle.
- `lorebase-reply.js` lance la préparation du lore à côté de la recherche et attend son résultat dans le bloc `finally`. Dans `agentic-retrieval.js`, la recherche initiale et le routage StoryArc ou la planification peuvent aussi tourner ensemble. Les rappels utilisent les candidats existants. Ces parcours peuvent toujours cumuler des appels de modèles distincts. Aucune nouvelle requête liée aux quatre corrections.
- Le budget EventBase ne couvre ni le lore, ni les faits épinglés, ni le récapitulatif. Une chaîne StoryArc reste entière. Une mesure du prompt final dans TauriTavern reste nécessaire avant tout plafond global.

### Persistance et limites

L’extracteur écrit les positions et empreintes. L’import conserve ces listes et le chargement de la collection reconstruit les index à partir des métadonnées. Les vérifications supplémentaires ne réécrivent pas les collections. Elles ciblent les annotations et la priorité de rappel. Elles ne purgent pas les résultats bruts d’un backend en attente de synchronisation.

Les tests isolés WebKitGTK et Chromium ont produit quatre enregistrements et 1 918 octets chacun. Les 257 tests ciblés passent. Le pont natif, les latences réseau et le comportement du modèle en session réelle restent à valider dans TauriTavern.
