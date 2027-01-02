# Journaux de preuve

Ce dossier contient les sorties brutes des commandes ayant servi à l'audit :

- `npm-test.log` : suite complète `npm test` ;
- `npm-test-coverage.log` : suite avec couverture `npm run test:coverage`.

## Note de rédaction

Les titres de certains tests de `tests/legacy-key-migration.test.js` affichent
la valeur factice `MADE_UP_KEY`, construite dans le test lui-même (chaîne
littérale répétée). Cette valeur a le format d'un jeton OpenRouter et a été
signalée par la protection contre les secrets de GitHub lors du premier push.
Ce n'est pas un secret réel : elle n'est utilisée que comme donnée de test.

Pour permettre le push sans désactiver cette protection, les occurrences de ce
jeton dans les deux journaux ont été remplacées par `[clé factice masquée]`.
Aucun autre contenu n'a été modifié et le nombre de lignes est inchangé.
