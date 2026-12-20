# Recall Lab — Muse Ember 1.1 et GLM 5.3 Flash (20 décembre 2026)

**Objet.** Tester `meta/muse-ember-1.1` et `z-ai/glm-5.3-flash` sur l'extraction consciente et la génération, avec et sans *thinking*, après Gemma 4 IT. **Aucun Glistening Gem / nokeep.**

**Statut.** Test exécuté sur 3 fenêtres d'extraction et 3 questions de génération (v5-02, v5-03, v5-04). Ce n'est pas l'évaluation RP complète ni le protocole à deux copies.

**Résultats bruts.** [`recall-lab-thinking-results-2026-12-20.json`](recall-lab-thinking-results-2026-12-20.json).

---

## 1. Ce que « thinking » veut dire ici

Les deux modèles **pensent obligatoirement** :

- `meta/muse-ember-1.1` : `reasoning_effort: none`, `thinking: disabled`, `enable_thinking: false` sont **refusés** par le fournisseur. Avec 300 jetons de sortie, tout part dans le raisonnement et `content` est vide ; il faut ~1 200 jetons pour obtenir une réponse.
- `z-ai/glm-5.3-flash` : pense par défaut (`reasoning` présent). `reasoning_effort: none` est refusé. `reasoning_effort: low` renvoie une réponse directe avec quasi zéro jeton de raisonnement : c'est le mode le plus proche d'un « sans thinking ».

Il n'y a donc **pas de vrai « sans thinking »** pour ces deux modèles. Les tests comparent :

- **Muse Ember 1.1 — thinking** (obligatoire) ;
- **GLM 5.3 Flash — thinking par défaut** ;
- **GLM 5.3 Flash — `reasoning_effort: low`** (réponse directe).

---

## 2. Extraction consciente

3 fenêtres (30–31, 92–93, 108–109), mémoire active, `eventbase_max_tokens = 4096`.

| Mode | Fenêtres valides | Événements | `known` | `updates` | Prompt / completion | Temps |
|---|---:|---:|---:|---:|---:|---:|
| Muse Ember 1.1 thinking | 0/3 | 0 | 0 | 0 | 11 498 / 8 192 | 12,7 s + 1,1 s + 14,5 s |
| GLM 5.3 Flash thinking | 0/3 | 0 | 0 | 0 | 17 364 / 12 288 | 86,3 s + 75,9 s + 91,1 s |
| **GLM 5.3 Flash low** | **3/3** | **5** | **0** | **2** | 17 364 / 2 331 | 19,0 s + 10,9 s + 11,7 s |

**Détails.**

- **Muse** : 30–31 et 108–109 sont **coupés à 4 096 jetons** (le raisonnement consomme tout) ; 92–93 est **bloqué par le filtre de sécurité**. Aucun événement produit.
- **GLM thinking** : les 3 fenêtres sont **coupées à 4 096 jetons** ; chaque appel prend 76–91 s. Inutilisable en l'état.
- **GLM low** : 30–31 → 3 événements ; 92–93 → 1 événement avec `updates` vers `eb_...90_0` ; 108–109 → 1 événement avec `updates` vers `eb_...106_0`. `known` = 0.

**Comparaison sur les mêmes 3 fenêtres** : Gemma 4 IT produisait 4 événements, 2 `updates`, 0 `known` ; GLM low en produit 5, 2 `updates`, 0 `known`. Les deux sont proches ; GLM low est plus lent (~14 s/appel contre ~5 s pour Gemma).

---

## 3. Génération

3 questions (v5-02, v5-03, v5-04), bloc mémoire dense top 10, juge Gemma 4 IT.

| Mode | v5-02 | v5-03 | v5-04 | Raisonnement |
|---|---:|---:|---:|---|
| Muse Ember 1.1 thinking | 2 | **bloqué** | **bloqué** | 0 |
| **GLM 5.3 Flash thinking** | **2** | **2** | **2** | 596 / 851 / 1 415 car. |
| GLM 5.3 Flash low | 2 | 2 | **0** | 0 |
| *(rappel) Gemma 4 IT* | 2 | 1 | 1 | — |
| *(rappel) GPT-6 Luna* | 2 | bloqué | bloqué | — |

**Lecture.**

1. **GLM 5.3 Flash thinking est le meilleur des modèles testés sur ces 3 questions** : 2/2/2, y compris v5-03 et v5-04 qui bloquaient GPT-6 Luna. Le raisonnement est long (jusqu'à 1 415 caractères) mais la réponse reste correcte.
2. **Sans thinking (`low`), v5-04 tombe à 0** : le raisonnement aide pour cette question. Pour la génération, le thinking de GLM est donc utile.
3. **Muse Ember 1.1** : bon sur v5-02 (2), mais **bloqué sur v5-03/v5-04** par le filtre du fournisseur. Il n'est pas un bon candidat pour le chat adulte, malgré un raisonnement obligatoire.
4. **v5-04 avait `expectedInTop10 = 0/1`** : le retrieval dense n'a pas trouvé le fait attendu. Les scores 2 viennent d'autres souvenirs ; à vérifier avec le vrai retrieval.
5. **Le juge Gemma n'a pas bloqué** sur les réponses ; c'est le juge utilisé pour tous les modes.

---

## 4. Décision

- **Génération** : **GLM 5.3 Flash avec thinking** est le candidat le plus prometteur (2/2/2). À tester sur la voix, l'agence, la cohérence RP et le coût réel. Le mode `low` est plus rapide mais perd v5-04.
- **Extraction** : **GLM 5.3 Flash low** est viable (5 événements, 2 `updates`, 0 `known`, ~14 s/appel), mais **Gemma 4 IT** est plus rapide et proche. Le **thinking** de GLM et de Muse est inutilisable à 4 096 jetons (troncature) et trop lent ; il faudrait monter la limite et mesurer.
- **Muse Ember 1.1** : **pas recommandé** pour ce cas d'usage (thinking obligatoire, extraction tronquée, génération adulte bloquée).
- **`known` reste à 0** pour tous les modèles : le chemin de skip n'est toujours pas démontré.
- **Ne pas changer les défauts globaux** ; garder l'extraction consciente opt-in ; choisir le modèle par tâche.
- **Aucun Glistening Gem / nokeep.**

---

## 5. Limites

- 3 fenêtres, 3 questions, un chat ; pas de protocole à deux copies ; aucune écriture.
- Les modes thinking d'extraction sont **invalides** à 4 096 jetons (troncature) ; ils ne disent pas ce que donnerait une limite plus haute.
- v5-04 sans fait attendu dans le top 10 ; scores à interpréter avec prudence.
- Juge Gemma 4 IT unique ; pas de revue humaine ; pas d'évaluation RP (voix, agence, scène).
- Les coûts USD ne sont pas comparés ; seuls les jetons et la latence le sont.

---

## 6. Prochaine étape

1. **Test synthétique `known`** avec GLM low et Gemma 4 IT.
2. **Évaluation RP** avec GLM 5.3 Flash thinking : 10–20 tours neutres, voix, agence, cohérence, frontières, revue humaine.
3. **Protocole à deux copies** avec GLM low ou Gemma 4 IT pour l'extraction.
4. **Mesurer le coût réel** de GLM thinking (raisonnement) avant de le proposer par défaut.

