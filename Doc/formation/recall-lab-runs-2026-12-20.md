# Recall Lab — résultats des runs réels (19–20 décembre 2026)

**Objet.** Analyser les 14 rapports Recall Lab produits les 19–20/12/2026 sur le chat Sam Ashina, et remplacer dans l'état des lieux la mention « aucun run réel » par ce que les runs montrent réellement.

> **Mise à jour 20/12/2026.** Ce journal décrit les 14 rapports. Le [protocole contrôlé](recall-lab-protocol-2026-12-20.md) exécuté ensuite montre que le `1,000` de v5 est reproduit par **gap 2**, pas par la dédup 0,92, et que la dédup n'a aucun effet sur les configurations natives testées. L'attribution des gains à la dédup dans les runs ci-dessous n'est donc **pas établie** ; lire les deux documents ensemble.

**Sources.** 14 rapports JSON exportés par l'extension (pièces jointes de la session), 5 jeux de questions dans le dépôt ([pilote 42 q](../../recall-lab-sam-ashina.json), [v2](../../recall-lab-sam-ashina-v2.json), [v3](../../recall-lab-sam-ashina-v3.json), [v4](../../recall-lab-sam-ashina-v4-validation.json), [v5](../../recall-lab-sam-ashina-v5-validation.json)) et l'export de collection du 18/12. Les 14 rapports analysés ne contiennent pas le snapshot complet des réglages A ; le format l'ajoute depuis le 20/12 ; voir « Limites de méthode ».

---

## 1. Cadre des runs

- **Collection** : `vf_eventbase_qdrant_sam_ashina_assistant_263886d6-3628-4095-9e27-cb132d823a93`, **89 événements** (export du 19/12/2026), pour v2–v5. Le pilote 42 q utilise l'export précédent de **166 événements** (`...dc2d707f...`, 18/12).
- **Modèle d'embedding** : `qwen/qwen3-embedding-8b`, 4096 dimensions (d'après l'export de collection).
- **Mode** : Recall Lab dry-run, **EventBase seul**, `k = 10`, Agent Mode et Story Arc forcés off, aucune extraction, aucune écriture, budget partagé non finalisé. Les embeddings de requête sont réels et peuvent être facturés.
- **Aucun label `stale`** dans les cinq jeux : la fausse supersession et `updates` ne sont donc pas mesurés.
- **Heures** : UTC, comme dans les rapports.

### Les cinq jeux

| Jeu | Questions | Attendus | Interdits | Stale | Collection | Rôle |
|---|---:|---:|---:|---:|---|---|
| Pilote 42 q | 42 | 54 | 75 | 0 | 166 événements (18/12) | Premier banc, avant révision |
| v2 38 q | 38 | 47 | 75 | 0 | 89 événements (19/12) | Banc initial, avant révision v3 |
| v3 38 q | 38 | 41 | 19 | 0 | 89 événements | Banc de développement, révisé |
| v4 24 q | 24 | 25 | 48 | 0 | 89 événements | Jeu tenu à l'écart, après réglages v3 |
| v5 12 q | 12 | 13 | 24 | 0 | 89 événements | Confirmation, événements jamais attendus |

Le pilote et v2 ne sont pas comparables à v3–v5 : collection différente pour le pilote, étiquettes révisées entre v2 et v3 (questions reformulées, attendus redondants retirés, interdits allégés).

---

## 2. Tous les runs

Format : **R@10 / MRR / contamination / complet** (complet = questions dont tous les attendus sont dans le top 10). `—` = pas de profil B.

| Date UTC | Jeu | A | B — overrides | B | Note |
|---|---|---|---|---|---|
| 18/12 19:37 | Pilote 42 q | 0,877 / 0,468 / 36 / 35-42 | — | — | Baseline, collection 166 événements |
| 19/12 21:10 | v2 38 q | 0,811 / 0,623 / 31 / 29-38 | — | — | Baseline avant révision |
| 19/12 21:24 | v3 38 q | 0,947 / 0,658 / 12 / 36-38 | — | — | Baseline v3 |
| 19/12 21:36 | v3 38 q | 0,947 / 0,658 / 12 / 36-38 | `{"eventbase_event_variety": 0}` | 0,947 / 0,658 / 10 / 36-38 | Même rappel, −2 contamination |
| 19/12 21:41 | v3 38 q | 0,947 / 0,658 / 12 / 36-38 | `{"eventbase_native_rerank": true}` | 0,921 / 0,779 / 8 / 35-38 | Meilleur MRR, rappel en baisse |
| 19/12 21:43 | v3 38 q | 0,947 / 0,658 / 12 / 36-38 | `{"eventbase_native_rerank": true, "eventbase_dedup_window_gap": 2}` | **1,000 / 0,804 / 10 / 38-38** | Meilleur v3 |
| 19/12 21:46 | v3 38 q | 0,947 / 0,658 / 12 / 36-38 | `{"eventbase_dedup_window_gap": 2}` | 0,947 / 0,637 / 11 / 36-38 | MRR en baisse |
| 20/12 00:12 | v3 38 q | 0,921 / 0,789 / 8 / 35-38 | `{"eventbase_dedup_content_similarity": 0.92}` | 0,974 / 0,807 / 11 / 37-38 | **A différent de la baseline** ; voir §5 |
| 19/12 22:09 | v4 24 q | 0,854 / 0,696 / 13 / 20-24 | `{"eventbase_native_rerank": true, "eventbase_dedup_window_gap": 2}` | 0,875 / 0,692 / 21 / 21-24 | Contamination +8 ; A/B valide |
| 19/12 22:13 | v4 24 q | 0,771 / 0,494 / 17 / 18-24 | `{"eventbase_native_rerank": true, "eventbase_dedup_window_gap": 2}` | 0,875 / 0,692 / 21 / 21-24 | **A différent** ; B identique au run précédent |
| 19/12 22:35 | v4 24 q | 0,854 / 0,696 / 13 / 20-24 | `{"eventbase_rerank_w_importance": 0.05}` | 0,896 / 0,728 / 12 / 21-24 | Gain modéré |
| 19/12 22:50 | v4 24 q | 0,854 / 0,696 / 13 / 20-24 | `{"eventbase_rerank_w_importance": 0.05, "eventbase_rerank_w_recency": 0.05}` | **0,938 / 0,735 / 12 / 22-24** | Meilleur v4 |
| 19/12 23:53 | v5 12 q | 0,958 / 0,847 / 4 / 11-12 | `{"eventbase_rerank_w_importance": 0.2, "eventbase_rerank_w_recency": 0.1}` | 0,958 / 0,845 / 5 / 11-12 | B force les valeurs par défaut ; A non documenté, écart difficile à interpréter |
| 20/12 00:23 | v5 12 q | 0,958 / 0,847 / 4 / 11-12 | `{"eventbase_dedup_content_similarity": 0.92}` | **1,000 / 0,845 / 4 / 12-12** | Récupère v5-09 |

---

## 3. Meilleur réglage par jeu

| Jeu | Baseline A | Meilleur B | B | Δ R@10 | Δ contamination |
|---|---|---|---|---|---:|---:|
| v3 | 0,947 / 0,658 / 12 / 36-38 | `native_rerank + gap 2` | 1,000 / 0,804 / 10 / 38-38 | +0,053 | −2 |
| v4 | 0,854 / 0,696 / 13 / 20-24 | `importance 0,05 + recency 0,05` | 0,938 / 0,735 / 12 / 22-24 | +0,084 | −1 |
| v5 | 0,958 / 0,847 / 4 / 11-12 | `dedup_content_similarity 0,92` (run) ; `gap 2` (protocole) | 1,000 / 0,845 / 4 / 12-12 | +0,042 | 0 |

**Aucun réglage ne gagne sur les trois jeux.** C'est le résultat le plus important : le réglage qui sauve v3 (`native_rerank + gap 2`) fait exploser la contamination sur v4 (13 → 21) ; le réglage qui gagne v4 (`importance/recency 0,05`) n'a pas été testé sur v3 ; le run v5 attribuait son gain à `dedup 0,92`, mais le protocole contrôlé le reproduit avec `gap 2`.

---

## 4. Performance par type de question (baseline)

| Type | v3 (q, R@10) | v4 (q, R@10) | v5 (q, R@10) |
|---|---:|---:|---:|
| `fact` | 9, 0,900 | 6, 1,000 | 5, 1,000 |
| `relation` | 10, 1,000 | 6, 0,833 | 4, 1,000 |
| `temporal` | 4, 0,750 | 4, 0,750 | 1, 1,000 |
| `thread` | 7, 1,000 | 4, 0,800 | 1, 0,500 |
| `recent` | 4, 1,000 | 2, 1,000 | — |
| `hard-negative` | 4, 1,000 | 2, 0,500 | 1, 1,000 |

**Manqués notables.**

- v3 : `q04-ichigo-perception` (fact) et `q27-toit` (temporal). `native_rerank + gap 2` récupère les deux.
- v4 : `v10-shiki-promesse` (relation), `v16-appeler-sam` (thread, 1 attendu sur 2), `v17-seuil-0730` (temporal), `v22-chisa-poemes` (hard-negative). `importance + recency 0,05` récupère v10 et v22 ; v16 et v17 restent manqués. `native + gap 2` récupère v10 et v16, mais casse v01 et augmente fortement la contamination.
- v5 : `v5-09-nom-bandages` (thread, 1 attendu sur 2) est le seul manqué ; le run B le récupère avec `dedup 0,92`, mais le protocole contrôlé le reproduit avec `gap 2`.

**Lecture.** Les questions `temporal` et `thread` restent les plus fragiles ; or StoryArc est forcé off dans Recall Lab. On ne sait donc pas si StoryArc résoudrait ces manqués. Les `hard-negative` v4 montrent aussi qu'un top-k 10 peut ramener des distracteurs plausibles.

---

## 5. Ce que les runs ont appris

1. **La dédup par contenu a été testée, mais son effet n'est pas établi.** Les runs B avec `0,92` montrent un gain sur v5 et une hausse de contamination sur v3 ; le protocole contrôlé ne reproduit aucun de ces effets et attribue le `1,000` de v5 à `gap 2`. Il faut un A/B propre avec snapshot avant de conclure.
2. **Le re-rank natif Qdrant est un pari risqué.** Sur v3, `native_rerank` seul améliore MRR (0,658 → 0,779) et baisse la contamination (12 → 8), mais perd du rappel (0,947 → 0,921). Avec `gap 2`, v3 atteint 1,000 / 0,804 / 10. Sur v4 tenu à l'écart, le même couple donne 0,875 / 0,692 / 21 : la contamination double. Le jeu v4 a fait son travail : il a attrapé une régression que v3 seule n'aurait pas vue.
3. **Baisser les poids importance/récence aide v4.** `importance 0,05` seul : 0,896 / 0,728 / 12. Avec `recency 0,05` : 0,938 / 0,735 / 12. C'est le meilleur résultat v4, avec moins de contamination. Mais ce n'est testé que sur un chat et un modèle d'embedding.
4. **La contamination reste le point faible.** v3 : 12 labels interdits injectés sur 19 (63 %), 12 questions touchées sur 38. v4 : 13 sur 48 (27 %), 11 questions sur 24. v5 : 4 sur 24 (17 %), 4 questions sur 12. Le top-k 10 ramène souvent des distracteurs « tentants ». Aucun réglage testé ne fait baisser la contamination de façon robuste sur les trois jeux.
5. **Les manqués se concentrent sur temporal/thread.** v4 `v17-seuil-0730` (temporal) et `v16-appeler-sam` (thread) résistent aux meilleurs réglages ; v3 `q27-toit` (temporal) est récupéré par `native + gap 2` ; v5 `v5-09` (thread) par `gap 2` dans le protocole contrôlé. Il faut mesurer StoryArc, ou au moins un mode « date/thread » dans Recall Lab, avant de conclure.
6. **La baseline A n'est pas stable d'un run à l'autre.** v3 : 0,947 / 0,658 / 12 à 21:24, puis 0,921 / 0,789 / 8 à 00:12. v4 : 0,854 / 0,696 / 13 à 22:09, puis 0,771 / 0,494 / 17 à 22:13. Les 14 rapports n'enregistrent que les overrides de B, pas le snapshot des réglages A. Il est donc impossible de savoir si ces écarts viennent d'un réglage laissé actif, d'un changement de collection ou d'autre chose. **Toute comparaison doit rester dans un même run (A/B), pas entre runs.**
7. **Les 14 rapports manquent de traçabilité.** Ils contiennent l'ID de collection, le dataset, k, les overrides B et les métriques ; ils ne contiennent ni le snapshot complet de A, ni le modèle d'embedding, ni le backend, ni le commit, ni le hash du dataset. Le format l'ajoute depuis le 20/12 ; les prochains runs seront reproductibles.
8. **Les runs ne mesurent que la recherche EventBase.** Pas d'extraction, pas de comparaison de deux extractions, pas de StoryArc/Agent Mode, pas de budget partagé finalisé, pas de génération. Les conclusions ne portent donc ni sur la qualité de l'extraction, ni sur la fidélité de la réponse, ni sur le plaisir de jeu.

---

## 6. Limites de méthode

- **Petit n** : 38, 24 et 12 questions ; un chat ; un modèle d'embedding ; une collection de 89 événements. Les écarts de 0,04–0,08 sont des signaux, pas des preuves statistiques.
- **A non constant** : v3 et v4 ont des runs où A diffère de la baseline ; seuls les runs avec un A identique à la baseline sont des A/B propres (v3 21:24–21:46 ; v4 22:09, 22:35, 22:50 ; v5 23:53, 00:24). Le run v3 de 00:12 est un A/B valide *dans le run*, mais son A n'est pas la baseline.
- **Contamination** : les taux ne sont pas comparables directement entre jeux (19, 48 et 24 labels interdits ; certains jeux ont 2 interdits par question, d'autres moins). Regarder aussi le nombre de questions touchées et la nature des distracteurs.
- **Stale absent** : aucun label périmé ; `falseSupersession` vaut 0 partout. `updates` et la supersession ne sont pas testés.
- **Pas de génération** : aucun jugement de cohérence, de voix, de frontière de connaissance ou d'agence.
- **Pas de snapshot dans les 14 rapports** : le réglage exact de A est inconnu ; les overrides B sont partiels (les autres poids gardent la valeur courante). Le format l'ajoute depuis le 20/12.
- **v5 est un jeu de confirmation** : il a été utilisé une fois ; il faut le geler.

---

## 7. Prochaines expériences

1. **Snapshot** : ajouté au rapport le 20/12 (réglages effectifs A/B, hashes, dataset, backend, embedding, version). Le commit n'est pas embarqué à l'exécution. Vérifier sur un run réel que A et B sont bien tracés.
2. **Refaire une baseline propre** sur v3, v4, v5 avec des réglages connus et identiques ; vérifier que A est stable.
3. **Tester les configurations combinées** sur les trois jeux :
   - `importance 0,05 + recency 0,05 + dedup 0,92` ;
   - `native_rerank + gap 2 + dedup 0,92` ;
   - `event_variety 0 + dedup 0,92` ;
   - `top_k 6` vs `10` (pas encore testé).
4. **Tester l'extraction consciente** avec deux copies du chat et `Profile B collection` (Recall Lab v2) ; le comparatif de deux extractions reste non mesuré.
5. **Ajouter des labels `stale` et des questions de mise à jour** pour mesurer `updates` et la fausse supersession.
6. **Mesurer la génération** sur un petit set (cohérence, frontières de connaissance, voix), avec revue humaine ; ne pas se fier à un juge LLM global (voir Mary, 2026).
7. **Ne changer les défauts qu'après validation croisée** sur au moins deux chats et deux modèles d'embedding. Les résultats actuels ne justifient pas de basculer `native_rerank`, `dedup_content_similarity` ou les poids par défaut.

---

## 8. Ce que cela change dans l'état des lieux

- La mention « aucun run réel » est **fausse** et a été retirée. Les runs existent, sont réels et exploitables.
- La dette de mesure n'est pas nulle : la traçabilité est outillée (snapshot), mais il reste **la validation croisée** (v3/v4/v5), **l'extraction** (deux copies) et **la génération**.
- La dédup par contenu a été testée, mais son effet n'est pas établi : le protocole contrôlé ne reproduit pas les gains des runs B.
- Le re-rank natif n'est pas un défaut à activer : c'est un candidat à valider, qui a échoué sur v4 (contamination).
- Les poids par défaut ne sont pas démontrés optimaux : v4 préfère `importance/recency 0,05`, mais un seul chat ne suffit pas.
- La priorité n°1 devient : **figer un protocole, utiliser le snapshot, puis croiser les réglages sur v3/v4/v5**, avant d'ajouter de nouvelles fonctionnalités coûteuses.
