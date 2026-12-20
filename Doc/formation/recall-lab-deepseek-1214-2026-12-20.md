# Recall Lab — DeepSeek 4.1 Flash 1214 et 1214-uncensored (20 décembre 2026)

**Objet.** Tester `deepseek/deepseek-v4.1-flash-1214` et `deepseek/deepseek-v4.1-flash-1214-uncensored`, avec et sans variante `:thinking`, sur l'extraction consciente et la génération. **Aucun Glistening Gem / nokeep.**

**Statut.** Test exécuté sur 3 fenêtres d'extraction (30–31, 92–93, 108–109) et 3 questions de génération (v5-02, v5-03, v5-04). Ce n'est pas l'évaluation RP complète ni le protocole à deux copies.

**Résultats bruts.** [`recall-lab-deepseek-1214-results-2026-12-20.json`](recall-lab-deepseek-1214-results-2026-12-20.json).

---

## 1. Modèles testés

Les quatre identifiants existent chez NanoGPT et répondent :

- `deepseek/deepseek-v4.1-flash-1214` (sans thinking) ;
- `deepseek/deepseek-v4.1-flash-1214:thinking` ;
- `deepseek/deepseek-v4.1-flash-1214-uncensored` (sans thinking) ;
- `deepseek/deepseek-v4.1-flash-1214-uncensored:thinking`.

Contrairement à Muse/GLM, ici le **sans thinking est disponible** : c'est le mode par défaut ; `:thinking` est une variante explicite.

---

## 2. Extraction consciente

3 fenêtres, mémoire active, `eventbase_max_tokens = 4096`.

| Mode | Fenêtres valides | Événements | `known` | `updates` | Prompt / completion | Temps total |
|---|---:|---:|---:|---:|---:|---:|
| `1214` | 3/3 | 6 | 0 | 1 | 17 712 / 2 064 | 27,7 s |
| `1214:thinking` | 1/3 | 1 | 0 | 1 | 17 790 / 11 953 | 121,4 s |
| **`1214-uncensored`** | **3/3** | **7** | **0** | **2** | 17 712 / 2 451 | 31,2 s |
| `1214-uncensored:thinking` | 2/3 | 3 | 0 | 3 | 17 790 / 11 099 | 111,4 s |

**Détails.**

- **Sans thinking** : les deux modèles produisent des événements valides. L'**uncensored** produit 7 événements et 2 `updates` (30–31 et 92–93), contre 6 événements et 1 `updates` pour le base.
- **Avec thinking** : le raisonnement consomme le budget. Le base est coupé sur 30–31 et 92–93 ; l'uncensored est coupé sur 30–31. Les appels valides prennent 32–43 s ; le total dépasse 110 s pour 3 fenêtres. Inutilisable en l'état pour l'extraction.
- **`known` = 0** pour les quatre modes.
- Sur les mêmes 3 fenêtres, le `deepseek-1017` précédent produisait 5 événements et 0 `updates` ; le `1214` fait mieux (6 événements, 1 `updates` ; uncensored : 7 événements, 2 `updates`).

---

## 3. Génération

3 questions, bloc mémoire dense top 10, juge Gemma 4 IT.

| Mode | v5-02 | v5-03 | v5-04 | Raisonnement |
|---|---:|---:|---:|---|
| `1214` | 1 | 2 | 2 | 0 |
| `1214:thinking` | 2 | 1 | 2 | 573 / 918 / 1 255 car. |
| `1214-uncensored` | 2 | 2 | **0** | 0 |
| **`1214-uncensored:thinking`** | **2** | **2** | **2** | 265 / 698 / 1 463 car. |
| *(rappel) GLM 5.3 Flash thinking* | 2 | 2 | 2 | 596 / 851 / 1 415 car. |
| *(rappel) Gemma 4 IT* | 2 | 1 | 1 | — |
| *(rappel) GPT-6 Luna* | 2 | bloqué | bloqué | — |

**Lecture.**

1. **`1214-uncensored:thinking` obtient 2/2/2**, comme GLM 5.3 Flash thinking : c'est le meilleur score de génération observé sur ces 3 questions.
2. **Le thinking aide pour v5-04** chez l'uncensored : sans thinking, 0 ; avec thinking, 2. Chez le base, le thinking échange v5-02 contre v5-03 (1/2/2 → 2/1/2).
3. **Aucun blocage de filtre** sur ces 3 questions, pour les quatre modes, y compris l'uncensored.
4. **v5-04 avait `expectedInTop10 = 0/1`** : le retrieval dense n'a pas trouvé le fait attendu. Les scores 2 viennent d'autres souvenirs ; à confirmer avec le vrai retrieval.
5. **Le juge Gemma n'a pas bloqué** sur les réponses.

---

## 4. Décision

- **Extraction** : utiliser le **sans thinking**. `1214-uncensored` est le meilleur des deux (7 événements, 2 `updates`, 0 `known`, ~10 s/appel) ; le base reste proche (6 événements, 1 `updates`). Le thinking est à éviter pour l'extraction à 4 096 jetons.
- **Génération** : **`1214-uncensored:thinking`** est un excellent candidat (2/2/2, pas de blocage), à comparer à **GLM 5.3 Flash thinking** sur la voix, l'agence, la cohérence RP et le coût.
- **Le base `1214`** reste utile si l'on veut un modèle non-uncensored ; en thinking il est moins bon sur ces 3 questions (2/1/2).
- **`known` reste à 0** pour tous les modes : le chemin de skip n'est toujours pas démontré.
- **Ne pas changer les défauts globaux** ; garder l'extraction consciente opt-in ; choisir le modèle par tâche.
- **Aucun Glistening Gem / nokeep.**

---

## 5. Limites

- 3 fenêtres, 3 questions, un chat ; pas de protocole à deux copies ; aucune écriture.
- Les modes thinking d'extraction sont **invalides** à 4 096 jetons (troncature) ; ils ne disent pas ce que donnerait une limite plus haute.
- v5-04 sans fait attendu dans le top 10 ; scores à interpréter avec prudence.
- Juge Gemma 4 IT unique ; pas de revue humaine ; pas d'évaluation RP.
- Les coûts USD ne sont pas comparés ; seuls les jetons et la latence le sont.

---

## 6. Prochaine étape

1. **Test synthétique `known`** avec `1214-uncensored` (sans thinking) et Gemma 4 IT.
2. **Évaluation RP** avec `1214-uncensored:thinking` et GLM 5.3 Flash thinking : 10–20 tours neutres, voix, agence, cohérence, frontières, revue humaine.
3. **Protocole à deux copies** avec `1214-uncensored` (sans thinking) pour l'extraction.
4. **Mesurer le coût réel** des modes thinking (raisonnement) avant de les proposer par défaut.

