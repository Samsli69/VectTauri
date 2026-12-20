# `updates` au rappel — 20 décembre 2026

**Statut.** Implémenté, testé, documenté ; pas encore mesuré sur une collection qui porte réellement des liens `updates`.
Spec : [`docs/superpowers/specs/2026-12-20-updates-at-recall-design.md`](../../docs/superpowers/specs/2026-12-20-updates-at-recall-design.md).

## Ce qui est livré

Jusqu'ici, l'extraction consciente écrivait `updates: <event_id>` sur un événement qui change un fait stocké, mais le
rappel ne lisait jamais ce lien : un fait périmé et son remplaçant pouvaient être injectés côte à côte, sans signal.
Désormais :

- **Bloc simple (EventBase et Agent Mode)** : quand un événement périmé est retrouvé, le rappel tire le remplaçant
  dans le bloc, le place **avant** l'ancien (pour que le budget puisse couper l'ancien, jamais le remplaçant), marque
  l'ancien `superseded_by: msg N` et le nouveau `updates: msg M`. Une chaîne est suivie jusqu'à son événement le plus
  récent ; plusieurs branches liées → toutes incluses (plafonnées), `superseded_by` nomme la plus récente.
- **StoryArc** : le bloc garde ses événements et reçoit le résumé du remplaçant dans la marque
  (`superseded_by: msg N — résumé`). Le budget StoryArc n'est pas modifié.
- **Avant → maintenant** : même si seul le nouvel événement est retrouvé, sa marque `updates` porte le résumé de
  l'ancien (`updates: msg 10 — ancien fait`). Le modèle voit donc les deux états.
- **`changed_since`** n'est plus imprimé sur un événement qui a un `superseded_by` explicite : le lien est une preuve
  plus forte que l'heuristique de sujets.
- **Aucune suppression, aucun appel modèle, aucun nouveau réglage.** Une collection sans lien `updates` produit un
  bloc identique à avant.

## Exemple de prompt (bloc simple, dense text)

Avant :

```text
# Event 1
message_order: 10
summary: Bo loses the silver ring at the harbor.
```

Après, quand l'ancien événement est retrouvé et que le nouveau existe :

```text
# Event 1
message_order: 10
superseded_by: msg 20
summary: Bo loses the silver ring at the harbor.

# Event 2
message_order: 20
updates: msg 10
summary: Bo finds the silver ring in his saddlebag and keeps it.
```

Le bandeau du bloc explique les deux marques et le suffixe `— résumé`. En StoryArc, une seule ligne :

```text
- #10: Bo loses the silver ring at the harbor. (superseded by msg 20 — Bo finds the silver ring in his saddlebag and keeps it.)
```

## Comment ça marche

- **Projection** : le subject index garde, par collection, le résumé et la position de chaque événement, et
  l'événement complet des seuls porteurs de `updates` (les seuls qui peuvent être tirés). Les insertions, éditions,
  suppressions, remplacements de fenêtre, compactions et purges de fin de chat la maintiennent à jour.
- **Résolution** : `eventbase-updates-core.js` est pur (aucune E/S) ; il suit toutes les branches, nomme la plus
  récente dans `superseded_by`, gère cycles, cibles manquantes, branches multiples, plafonds (6 événements par
  chaîne, 8 remplaçants par bloc) et le filtre de branche. Les marques sont posées sur des copies, jamais sur les
  événements en cache.
- **Budget** : le remplaçant est placé avant l'ancien ; le siège de rappel réservé est étendu à sa chaîne. Un ancien
  événement n'est donc jamais gardé sans son remplaçant, ou sans son résumé.
- **Recall Lab** : `resolvedStaleInjectedIds` liste les périmés injectés avec leur remplaçant ou son résumé ;
  `falseSupersessionCount` / `falseSupersessionRate` ne comptent que les périmés **non résolus**. `staleInjectedIds`
  garde tous les périmés injectés. La fixture RP porte les liens `updates` de ses paires `stale` (boussole, mariage,
  blessure, émeraude).

## Preuves

- **Boucle RP `updates` (20/12, soir)** : scénario neuf de 15 tours, A (mémoire OFF) = 25 événements / 0 update,
  B (mémoire ON) = 29 événements / 0 `known` / 9 `updates` ; 8 cibles, **8/8 résolues** par le rappel. Détail :
  [`recall-lab-updates-rp-2026-12-20.md`](recall-lab-updates-rp-2026-12-20.md) et
  [`recall-lab-updates-rp-results-2026-12-20.json`](recall-lab-updates-rp-results-2026-12-20.json). Limites :
  couverture d'extraction, simulation headless ; branches multiples corrigées (toutes les branches liées incluses).
- Tests : `tests/eventbase-updates-core.test.js` (chaîne, plus récent, toutes les branches, cycle, branche, cible
  manquante, plafonds, pas de tirage), `tests/eventbase-updates-recall.test.js` (bloc simple, budget + siège réservé,
  StoryArc, autre collection, résumé de repli), subject index, remplacement de fenêtre, Recall Lab (core, match,
  runner, adapter).
- `npm test` : 5 972 passés, 6 ignorés (5 978) ; 374 fichiers passés + 1 ignoré (375).
- Couverture : 85,27 % instructions, 80,51 % branches, 90,66 % fonctions, 86,00 % lignes ; 48 planchers OK.
- `test:rp` : 283 passés ; `test:rp:long` : 6 passés.

## Limites

- Une collection non listée dans l'index (ou un autre chat dont la collection n'a pas été listée dans cette session)
  ne résout aucun lien ; le bloc reste comme avant.
- Branches multiples : toutes les branches liées sont incluses jusqu'au plafond ; `superseded_by` nomme la plus
  récente. Une branche plus ancienne que le plafond peut être coupée ; un lien non écrit par l'extraction ne peut pas
  être montré.
- StoryArc affiche le résumé du remplaçant le plus récent, pas l'événement complet ni les autres branches.
- Le bloc simple ne tire pas l'ancien événement quand seul le nouveau est retrouvé ; il en montre le résumé dans la
  marque `updates`.
- Un run réel exige une collection qui contient des liens : la collection de 89 événements a été extraite avant le
  lien. La fixture RP et les tests couvrent le mécanisme, pas encore l'effet en jeu.

## Prochaine étape

1. Un run Recall Lab sur une collection qui porte des liens `updates` (par exemple la collection B de la boucle RP
   longue, ou une collection ré-extraite avec **Show stored events to the extractor**).
2. L'évaluation RP TauriTavern (deux chats jumeaux A/B) : cohérence, voix, frontières de connaissance, contradictions.
3. Si utile, tirer aussi l'ancien événement quand seul le nouveau remonte (chaîne complète dans le bloc simple), et
   l'UI « corriger ce souvenir ».
