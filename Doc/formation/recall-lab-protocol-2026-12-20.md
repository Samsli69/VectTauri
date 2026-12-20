# Recall Lab — protocole contrôlé exécuté (20 décembre 2026)

**Objet.** Exécuter le protocole de validation croisée sur v3, v4 et v5 avec la vraie fonction `retrieveEvents`, la collection Qdrant de 89 événements et les embeddings réels, après avoir ajouté le snapshot des réglages.

**Statut.** Le volet **retrieval** est exécuté et validé. Un **micro-A/B d'extraction consciente** a été exécuté sur 13 fenêtres (deepseek, Gemma 4 IT), 2 fenêtres (GPT-6 Luna), 3 fenêtres (Muse Ember 1.1, GLM 5.3 Flash) et 3 fenêtres (DeepSeek 1214 / 1214-uncensored) : voir [`recall-lab-extraction-2026-12-20.md`](recall-lab-extraction-2026-12-20.md), [`recall-lab-thinking-2026-12-20.md`](recall-lab-thinking-2026-12-20.md) et [`recall-lab-deepseek-1214-2026-12-20.md`](recall-lab-deepseek-1214-2026-12-20.md). Un **micro-test de génération** a été bloqué après 2 questions avec GPT-6 Luna, puis repris avec **Gemma 4 IT** (4 prompts), **GLM 5.3 Flash** (3 questions, 2/2/2 en thinking) et **DeepSeek 1214-uncensored thinking** (2/2/2) : voir [`recall-lab-generation-2026-12-20.md`](recall-lab-generation-2026-12-20.md), [`recall-lab-gemma-2026-12-20.md`](recall-lab-gemma-2026-12-20.md), [`recall-lab-thinking-2026-12-20.md`](recall-lab-thinking-2026-12-20.md) et [`recall-lab-deepseek-1214-2026-12-20.md`](recall-lab-deepseek-1214-2026-12-20.md). Un **test synthétique `known`** a montré que le skip fonctionne (DeepSeek 1214 sur 64–65, Gemma et GLM low sur 92–93) : voir [`recall-lab-known-2026-12-20.md`](recall-lab-known-2026-12-20.md). Une **boucle RP headless** de 6 tours neufs n'a produit ni `known` ni `updates` (A 10 événements, B 9) : voir [`recall-lab-rp-headless-2026-12-20.md`](recall-lab-rp-headless-2026-12-20.md). Une **boucle longue de 15 tours avec rappels volontaires** a produit **1 `updates`** et **0 `known`** (A 20 événements, B 18) : voir [`recall-lab-rp-long-2026-12-20.md`](recall-lab-rp-long-2026-12-20.md). Le protocole complet à deux copies et l'évaluation RP TauriTavern restent à faire.

**Résultats bruts.** [`recall-lab-protocol-results-2026-12-20.json`](recall-lab-protocol-results-2026-12-20.json) — 20 configurations × 3 jeux, avec métriques et manqués par question ; [`recall-lab-extraction-results-2026-12-20.json`](recall-lab-extraction-results-2026-12-20.json) ; [`recall-lab-generation-results-2026-12-20.json`](recall-lab-generation-results-2026-12-20.json) ; [`recall-lab-gemma-results-2026-12-20.json`](recall-lab-gemma-results-2026-12-20.json) ; [`recall-lab-thinking-results-2026-12-20.json`](recall-lab-thinking-results-2026-12-20.json) ; [`recall-lab-deepseek-1214-results-2026-12-20.json`](recall-lab-deepseek-1214-results-2026-12-20.json) ; [`recall-lab-known-results-2026-12-20.json`](recall-lab-known-results-2026-12-20.json) ; [`recall-lab-rp-headless-results-2026-12-20.json`](recall-lab-rp-headless-results-2026-12-20.json) ; [`recall-lab-rp-long-results-2026-12-20.json`](recall-lab-rp-long-results-2026-12-20.json).

---

## 1. Méthode

- **Collection** : `vf_eventbase_qdrant_sam_ashina_assistant_263886d6-3628-4095-9e27-cb132d823a93` (89 événements).
- **Embedding** : `qwen/qwen3-embedding-8b` via NanoGPT, 4096 dimensions.
- **Chat** : `Assistant - 2026-12-19@01h09m20s798ms.jsonl` (147 messages), lu comme `sourceChat` ; `chatLength = 147`.
- **Harnais** : un test Vitest temporaire (non commité) qui appelle la vraie `retrieveEvents()` de l'extension. Seuls les modules hôtes sont simulés (log, chat, backend) ; Qdrant, les vecteurs, le sparse encoder, les poids, le re-rank, la dédup, la variété et `sceneRecall` sont ceux du code. Agent Mode et Story Arc sont off.
- **Jeux** : v3 (38 q, développement), v4 (24 q, tenu à l'écart), v5 (12 q, confirmation). `k = 10`.
- **Aucune extraction, aucune génération** : les métriques portent sur le bloc EventBase, pas sur la réponse.

**Validation du harnais.** Il reproduit les runs connus, y compris les changements de baseline A :

| Run connu | Configuration reproduite | Attendu (R@10 / MRR / contamination) | Mesuré |
|---|---|---|---|
| v3 baseline 21:24 | `baseline` (JS, poids par défaut, dédup 0) | 0,947 / 0,658 / 12 | 0,9474 / 0,6583 / 12 |
| v3 `native` seul 21:41 | `native-default` (native, poids par défaut) | 0,921 / 0,779 / 8 | 0,9211 / 0,7785 / 8 |
| v3 `native + gap 2` 21:43 | `v3-native-gap2` | 1,000 / 0,804 / 10 | 1,0000 / 0,8035 / 10 |
| v4 baseline 22:09 | `native-default` | 0,854 / 0,696 / 13 | 0,8542 / 0,6962 / 13 |
| v4 A 22:13 | `baseline` (JS, poids par défaut) | 0,771 / 0,494 / 17 | 0,7708 / 0,4942 / 17 |
| v4 B 22:50 | `native-v4w` (native, poids 0,05/0,05) | 0,938 / 0,735 / 12 | 0,9375 / 0,7351 / 13* |
| v5 A | `native-v4w` | 0,958 / 0,847 / 4 | 0,9583 / 0,8472 / 4 |
| v5 B `dedup 0,92` | `native-v4w-gap2` (gap 2, pas la dédup) | 1,000 / 0,845 / 4 | 1,0000 / 0,8452 / 4 |

\* Un événement limite fait varier la contamination v4 de 12 à 13 selon le run ; c'est du bruit de bordure, pas une régression de rappel.

**Conséquence immédiate.** La « dérive de A » des 14 rapports est expliquée :

- v3 21:24 A = **JS baseline** ; v3 00:12 A = **native + poids 0,05/0,05**.
- v4 22:13 A = **JS baseline** ; v4 22:09/22:35/22:50 A = **native + poids par défaut**.
- v5 A = **native + poids 0,05/0,05**.

Le snapshot des réglages aurait rendu ces états explicites ; c'est exactement ce qu'il fallait.

---

## 2. Matrice contrôlée

Format : **R@10 / MRR / contamination / complet**. Les configurations `native-*` utilisent le re-rank natif Qdrant ; `baseline` et `v4+dedup` utilisent le chemin JS.

| Configuration | v3 (38 q) | v4 (24 q) | v5 (12 q) |
|---|---|---|---|
| `baseline` (JS, poids défaut, dédup 0) | 0,947 / 0,658 / 12 / 36-38 | 0,771 / 0,494 / 17 / 18-24 | 0,708 / 0,358 / 6 / 8-12 |
| `native-default` (native, poids défaut, dédup 0) | 0,921 / 0,779 / 8 / 35-38 | 0,854 / 0,696 / 13 / 20-24 | 0,958 / 0,844 / 5 / 11-12 |
| `native-v4w` (native, 0,05/0,05, gap 10, dédup 0) | 0,921 / 0,789 / 8 / 35-38 | 0,938 / 0,735 / 13 / 22-24 | 0,958 / 0,847 / 4 / 11-12 |
| `current` (native, 0,05/0,05, gap 10, dédup 0,92) | 0,921 / 0,789 / 8 / 35-38 | 0,938 / 0,735 / 13 / 22-24 | 0,958 / 0,847 / 4 / 11-12 |
| `native-v4w-gap2` (native, 0,05/0,05, gap 2) | **1,000** / 0,814 / 11 / 38-38 | 0,958 / 0,722 / **24** / 23-24 | **1,000** / 0,845 / 4 / 12-12 |
| `v3-native-gap2` (native, poids défaut, gap 2) | **1,000** / 0,804 / 10 / 38-38 | 0,875 / 0,692 / 21 / 21-24 | 0,958 / 0,843 / 5 / 11-12 |
| `native-v4w-top6` (top-k 6) | 0,921 / 0,789 / 9 / 35-38 | 0,854 / 0,722 / 9 / 20-24 | 0,958 / 0,847 / 3 / 11-12 |
| `native-v4w-variety0` (variété 0) | 0,921 / 0,789 / 9 / 35-38 | 0,938 / 0,735 / 13 / 22-24 | 0,958 / 0,847 / 7 / 11-12 |
| `native-default-dedup` (native, poids défaut, dédup 0,92) | 0,921 / 0,779 / 8 / 35-38 | 0,854 / 0,696 / 13 / 20-24 | 0,958 / 0,844 / 5 / 11-12 |
| `v4+dedup` (JS, 0,05/0,05, dédup 0,92) | 0,895 / 0,704 / 12 / 34-38 | 0,771 / 0,609 / 14 / 18-24 | 0,708 / 0,552 / 7 / 8-12 |

---

## 3. Ce que le protocole établit

### 3.1 Le re-rank natif est un vrai gain sur v4/v5, pas sur v3

Passer du JS au natif (poids par défaut, gap 10, dédup 0) :

- v3 : rappel **0,947 → 0,921** (perte de q04 et q27), mais MRR 0,658 → 0,779 et contamination 12 → 8.
- v4 : rappel **0,771 → 0,854**, MRR 0,494 → 0,696, contamination 17 → 13.
- v5 : rappel **0,708 → 0,958**, MRR 0,358 → 0,844, contamination 6 → 5.

Le gain est massif sur v4/v5 ; v3 paie un peu de rappel. C'est un arbitrage, pas une victoire universelle.

### 3.2 Le meilleur réglage cohérent est `native-v4w` / `current`

Avec le re-rank natif, les poids **cosinus 0,55 / importance 0,05 / persistance 0,15 / récence 0,05** (normalisés), gap 10, variété 0,15 :

- v3 : 0,921 / 0,789 / 8
- v4 : 0,938 / 0,735 / 13
- v5 : 0,958 / 0,847 / 4

Les réglages **actuels** (`current`) donnent exactement les mêmes résultats que `native-v4w` : la dédup 0,92 ne change rien sur ces trois jeux. Les poids actuels (0,707/0,05/0,193/0,05) sont équivalents aux poids 0,55/0,05/0,15/0,05 sur ce chat.

### 3.3 `gap 2` est un mode « rappel maximal » au prix de la contamination

`native-v4w-gap2` atteint **1,000 sur v3 et v5**, mais **24 contaminations sur v4** (contre 13 avec gap 10). C'est le compromis le plus net du protocole :

- v3 : 1,000 / 0,814 / 11
- v4 : 0,958 / 0,722 / 24
- v5 : 1,000 / 0,845 / 4

`gap 2` ne doit pas être le défaut. Il peut être proposé comme mode « rappel maximal » pour une campagne où l'on accepte de ramener plus de distracteurs.

### 3.4 La dédup 0,92 n'est pas démontrée

Sur les configurations natives testées, `dedup_content_similarity 0,92` **ne change aucune métrique** (v3, v4, v5). Le résultat v5 1,000 / 0,845 / 4 attribué à la dédup dans le run de 00:24 est reproduit par **gap 2**, pas par la dédup. Le run v3 0,974 / 0,807 / 11 n'est pas reproduit non plus.

Conclusion : **la dédup reste opt-in et non prouvée**. Les anciens runs ne permettent pas de lui attribuer les gains, faute de snapshot de A. Il faut un A/B propre avec le nouveau format avant de la passer par défaut.

### 3.5 `top-k 6` et `variété 0` ne sont pas recommandés

- `top-k 6` : v4 perd 0,084 de rappel (0,938 → 0,854) pour 4 contaminations de moins ; v5 gagne 1 contamination (4 → 3) ; v3 en gagne 1 (8 → 9). Pas un gain net.
- `variété 0` : v3 +1 contamination (8 → 9), v5 +3 (4 → 7), aucun gain de rappel. À garder à 0,15.

### 3.6 Le snapshot est indispensable

Les anciens runs ne permettent pas de savoir si A était JS ou natif, ni quels poids étaient actifs. Le protocole a dû **reconstruire** les états A par reproduction. Avec le snapshot, chaque run porte `profiles.A.settings`, `settingsHash`, `datasetHash`, `environment` ; ce travail devient inutile.

---

## 4. Ce qui reste du protocole

Le harnais est limité au retrieval. Les deux volets suivants demandent TauriTavern et des appels LLM :

### 4.1 Extraction consciente — micro-A/B fait

Le micro-A/B est dans [`recall-lab-extraction-2026-12-20.md`](recall-lab-extraction-2026-12-20.md) : 13 fenêtres deepseek, 2 fenêtres GPT-6 Luna, 30 appels, aucune écriture.

- **`known` : 0** sur les 13 fenêtres réelles. Le test synthétique montre que le skip **fonctionne** quand la fenêtre répète vraiment un événement stocké : DeepSeek 1214 base/uncensored sautent M1/M2 sur 64–65 ; Gemma saute M2 et lie M1 sur 92–93 ; GLM low saute M1/M2 sur 92–93.
- **`updates` : 0 avec deepseek, 3 avec GPT-6 Luna.** Le lien fonctionne avec un modèle qui suit le format, pas avec le modèle EventBase actuel.
- **Événements : 21 → 25 (deepseek), 2 → 3 (Luna).** Pas de réduction ; la mémoire consciente ajoute des liens et parfois des événements.
- **Coût : +~1 000 jetons d'entrée par fenêtre (deepseek), +~750 (Luna).**
- **Conclusion :** garder le réglage opt-in ; avec le modèle actuel, c'est un coût sans bénéfice mesuré ; avec GPT-6 Luna, les liens apparaissent, les skips restent à prouver.
- **Suivi Gemma 4 IT (13 fenêtres) :** 0 `known`, 2 `updates`, 25 `off` / 24 `on`, 145 254 / 16 817 jetons. Sur les 2 fenêtres communes, 1 lien contre 3 pour GPT-6 Luna. Candidat viable, pas gain décisif.
- **Muse Ember 1.1 / GLM 5.3 Flash (3 fenêtres) :** thinking obligatoire ; l'extraction en thinking est **tronquée à 4 096 jetons** (Muse 2/3, GLM 3/3) et très lente (76–91 s/appel pour GLM). **GLM low** est valide : 5 événements, 2 `updates`, 0 `known`, ~14 s/appel. Muse n'est pas recommandé.
- **DeepSeek 1214 (3 fenêtres) :** sans thinking valide : `1214` 6 événements / 1 `updates` ; `1214-uncensored` 7 événements / 2 `updates` ; 0 `known`. En thinking, l'extraction est tronquée (base 2/3, uncensored 1/3) et prend 32–43 s/appel.
- **Test synthétique `known` (2 fenêtres) :** DeepSeek 1214 base/uncensored sautent 2/2 sur 64–65 ; Gemma saute 1/2 et lie 1 sur 92–93 ; GLM low saute 2/2 sur 92–93. Le comportement dépend du modèle et de la fenêtre ; GLM low sort vide sur 64–65.

**Reste à faire :**

1. **Test synthétique `known` (fait)** : le skip fonctionne ; il reste à mesurer son gain réel sur les fenêtres réelles.
2. **Deux copies** : dupliquer le chat, lire A avec le réglage off et B avec on, lancer Recall Lab v2 avec `Profile B collection`, comparer « non stocké » vs « stocké non trouvé », faux skips, liens `updates`, coût.
3. Ne pas activer par défaut avant un gain mesuré sur v3/v4/v5 et un autre chat.

### 4.2 Génération — tentative partielle, bloquée

Un micro-test QA ancré a été tenté sur v5-01..v5-04 avec `gpt-6-luna` (top 10 par recherche dense, avec/sans bloc mémoire, juge LLM) : voir [`recall-lab-generation-2026-12-20.md`](recall-lab-generation-2026-12-20.md).

- **v5-01** : avec 1, sans 1 (ambiance ; le juge signale des détails venus d'autres souvenirs).
- **v5-02** : avec **2**, sans **0** (le bloc mémoire est utilisé pour un fait précis).
- **v5-03 et v5-04** : bloquées par le filtre de sécurité du fournisseur (chat adulte).
- **Suivi Gemma 4 IT** : les 4 questions passent (v5-01 1/1, v5-02 2/0, v5-03 1/0, v5-04 1/0). Le juge GPT-6 Luna a bloqué sur la réponse de v5-04 ; v5-04 a été jugée par Gemma.
- **Muse Ember 1.1 / GLM 5.3 Flash** : Muse passe v5-02 (2) mais bloque v5-03/v5-04 ; **GLM thinking** donne 2/2/2 (raisonnement 596/851/1 415 car.) ; **GLM low** donne 2/2/0. Le thinking aide pour v5-04.
- **DeepSeek 1214** : `1214` 1/2/2 ; `1214:thinking` 2/1/2 ; `1214-uncensored` 2/2/0 ; **`1214-uncensored:thinking` 2/2/2**. Aucun blocage de filtre ; le thinking aide pour v5-04 chez l'uncensored.

**Conclusion.** Le bloc mémoire est utilisé pour les faits précis ; l'échantillon est trop petit et le fournisseur filtré bloque le contenu adulte. L'évaluation RP (voix, agence, cohérence, frontières) reste à faire avec le prompt/modèle réels de TauriTavern.

1. Choisir 10–20 tours neutres (ou un fournisseur compatible) et générer A/B.
2. Évaluer : cohérence, frontières de connaissance, voix, agence, répétition, continuité.
3. Revue humaine à l'aveugle sur un sous-ensemble ; ne pas se fier à un juge LLM global (Mary, 2026).
4. Mesurer aussi les jetons, le coût et la latence.
5. Prévoir une rédaction/expurgation si le fournisseur filtre le contenu adulte.

### 4.3 Mises à jour et abstention

1. Ajouter des labels `stale` et des questions de mise à jour.
2. Mesurer `falseSupersession` et le taux de « je ne sais pas ».
3. Tester `updates` au rappel avant de le proposer.

### 4.4 Boucle RP headless — fait

6 tours neutres au lycée, générés par DeepSeek 1214-uncensored thinking, extraits en A (mémoire OFF) et B (mémoire ON) avec DeepSeek 1214-uncensored sans thinking :

- **A : 10 événements** ; **B : 9 événements** ; **0 `known`, 0 `updates`**.
- B avait 5–6 voisins mémoire par tour, dont les promesses pertinentes ; les nouveaux tours ajoutaient chaque fois des détails nouveaux.
- B a 1 événement de moins que A, mais ce **n'est pas un skip** (`known` = 0) : variation de génération.

**Lecture.** Sur une vraie boucle RP de 6 tours, la mémoire consciente **n'a rien déclenché**. Le mécanisme fonctionne (test synthétique), mais le skip est rare tant que les tours ne répètent pas exactement un fait. Détail : [`recall-lab-rp-headless-2026-12-20.md`](recall-lab-rp-headless-2026-12-20.md).

**Boucle longue (15 tours, rappels volontaires).** Même dispositif, avec promesse répétée mot pour mot (tours 4 et 6), promesse modifiée (tour 7), autres rappels (11, 14) : **A = 20 événements, B = 18, 0 `known`, 1 `updates`** au tour 7 (la promesse change pour une maison séparée, liée à la promesse du tour 4). Le `known` ne s'est pas déclenché malgré les répétitions : chaque scène ajoutait du contexte nouveau. Détail : [`recall-lab-rp-long-2026-12-20.md`](recall-lab-rp-long-2026-12-20.md).

---

## 5. Recommandation

1. **Garder les réglages actuels** pour ce chat : natif, poids 0,05/0,05, gap 10, variété 0,15, top-k 10. La dédup 0,92 peut rester à 0 sur ce chat ; elle n'apporte rien ici.
2. **Ne pas activer `gap 2` par défaut** : il gagne du rappel mais coûte 11 contaminations de plus sur v4.
3. **Ne pas changer les défauts globaux** sur un seul chat et un seul modèle d'embedding. `native_rerank` reste opt-in ; les poids 0,05/0,05 sont un réglage de campagne.
4. **Refaire un A/B dédup propre** avec le snapshot, sur v3/v4/v5 et un autre chat, avant de conclure.
5. **Garder l'extraction consciente opt-in.** Le test synthétique `known` prouve que le skip fonctionne, mais 0 skip sur les 13 fenêtres réelles, 0 skip/0 lien sur 6 tours RP neufs, et 0 skip/1 lien sur 15 tours avec rappels volontaires : le gain réel est rare et passe surtout par `updates`. Choisir le modèle avant d'activer.
6. **Faire le protocole complet à deux copies et l'évaluation RP TauriTavern** avant de promettre la mémoire consciente ou la qualité narrative. La boucle headless de 15 tours n'a produit qu'un `updates` et aucun `known` ; Gemma 4 IT passe les 4 prompts, GLM thinking et DeepSeek 1214-uncensored thinking obtiennent 2/2/2, mais ce n'est pas une évaluation RP complète.
7. **Choisir par tâche** : GLM 5.3 Flash thinking ou DeepSeek 1214-uncensored thinking pour la génération (2/2/2, coût/latence à mesurer) ; DeepSeek 1214-uncensored sans thinking, Gemma 4 IT ou GLM low pour l'extraction ; Muse Ember 1.1 n'est pas recommandé (thinking obligatoire, extraction tronquée, génération adulte bloquée).
8. **Prochaine priorité** : le protocole à deux copies (A sans mémoire, B avec), puis `updates` au rappel et l'évaluation RP. Le `known` est rare en RP ; le deux-copies et le consommateur `updates` sont les seuls tests qui peuvent décider si la feature mérite d'être activée.

---

## 6. Limites

- Un chat, un modèle d'embedding, 89 événements, 38/24/12 questions.
- Le harnais reproduit la fonction `retrieveEvents` avec des mocks hôte ; il ne prouve pas le comportement de l'UI TauriTavern.
- L'A/B d'extraction porte sur 13 fenêtres deepseek et 2 fenêtres GPT-6 Luna, sans écriture ni collection B ; ce n'est pas le protocole complet à deux copies.
- Le micro-test de génération ne couvre que 2 questions (v5-01, v5-02) ; v5-03 et v5-04 ont été bloquées par le filtre de sécurité du fournisseur. Ce n'est pas une évaluation RP.
- Le suivi Gemma couvre 13 fenêtres d'extraction et 4 questions de génération ; v5-04 a été jugée par Gemma, pas par GPT-6 Luna ; ce n'est toujours pas une évaluation RP.
- Le suivi Muse/GLM ne couvre que 3 fenêtres et 3 questions ; les modes thinking d'extraction sont invalides à 4 096 jetons (troncature) et n'ont pas été retestés à une limite plus haute ; v5-04 avait `expectedInTop10 = 0/1`.
- Le suivi DeepSeek 1214 ne couvre que 3 fenêtres et 3 questions ; les modes thinking d'extraction sont invalides à 4 096 jetons (troncature) ; v5-04 avait `expectedInTop10 = 0/1`.
- Le test `known` ne couvre que 2 fenêtres et 4 modèles ; il prouve le mécanisme, pas le gain réel ; GLM low sort vide sur 64–65 ; DeepSeek ne saute pas sur 92–93.
- Les boucles RP headless ne couvrent que 6 et 15 tours neutres, un chat, un modèle de génération et un retrieval simplifié ; 0 `known` partout, 1 `updates` sur 15 tours ; elles ne remplacent pas le prompt/preset TauriTavern.
- Les embeddings du fournisseur peuvent varier légèrement ; la contamination v4 varie de 12 à 13 sur un événement limite.
- Aucun appel d'extraction, aucune génération, aucun label `stale`.
- Le commit exact n'est pas dans le rapport ; la version du manifeste l'est.

---

## 7. Overrides pour reproduire dans Recall Lab

À coller dans **Profile B overrides** (les valeurs non citées restent celles de A). Chaque bloc est un JSON valide.

**Baseline JS**

```json
{"eventbase_native_rerank":false,"eventbase_dedup_content_similarity":0,"eventbase_dedup_window_gap":10,"eventbase_event_variety":0.15,"eventbase_rerank_w_cosine":0.55,"eventbase_rerank_w_importance":0.20,"eventbase_rerank_w_persist":0.15,"eventbase_rerank_w_recency":0.10,"eventbase_retrieval_top_k":10}
```

**`native-v4w` — meilleur réglage cohérent**

```json
{"eventbase_native_rerank":true,"eventbase_dedup_content_similarity":0,"eventbase_dedup_window_gap":10,"eventbase_event_variety":0.15,"eventbase_rerank_w_cosine":0.55,"eventbase_rerank_w_importance":0.05,"eventbase_rerank_w_persist":0.15,"eventbase_rerank_w_recency":0.05,"eventbase_retrieval_top_k":10}
```

**`current` — réglages actuels**

```json
{"eventbase_native_rerank":true,"eventbase_dedup_content_similarity":0.92,"eventbase_dedup_window_gap":10,"eventbase_event_variety":0.15,"eventbase_rerank_w_cosine":0.707,"eventbase_rerank_w_importance":0.05,"eventbase_rerank_w_persist":0.193,"eventbase_rerank_w_recency":0.05,"eventbase_retrieval_top_k":10}
```

**`native-v4w + gap 2` — rappel maximal, contamination v4**

```json
{"eventbase_native_rerank":true,"eventbase_dedup_content_similarity":0,"eventbase_dedup_window_gap":2,"eventbase_event_variety":0.15,"eventbase_rerank_w_cosine":0.55,"eventbase_rerank_w_importance":0.05,"eventbase_rerank_w_persist":0.15,"eventbase_rerank_w_recency":0.05,"eventbase_retrieval_top_k":10}
```

**`native-v4w + top-k 6`**

```json
{"eventbase_native_rerank":true,"eventbase_dedup_content_similarity":0,"eventbase_dedup_window_gap":10,"eventbase_event_variety":0.15,"eventbase_rerank_w_cosine":0.55,"eventbase_rerank_w_importance":0.05,"eventbase_rerank_w_persist":0.15,"eventbase_rerank_w_recency":0.05,"eventbase_retrieval_top_k":6}
```

**`native-v4w + variété 0`**

```json
{"eventbase_native_rerank":true,"eventbase_dedup_content_similarity":0,"eventbase_dedup_window_gap":10,"eventbase_event_variety":0,"eventbase_rerank_w_cosine":0.55,"eventbase_rerank_w_importance":0.05,"eventbase_rerank_w_persist":0.15,"eventbase_rerank_w_recency":0.05,"eventbase_retrieval_top_k":10}
```
