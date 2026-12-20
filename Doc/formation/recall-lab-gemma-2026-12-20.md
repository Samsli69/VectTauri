# Recall Lab — suivi Gemma 4 IT (20 décembre 2026)

**Objet.** Tester `google/gemma-4-31b-it` comme alternative à deepseek et GPT-6 Luna pour l'extraction consciente et la génération, après le blocage de v5-03/v5-04 par le filtre du fournisseur. **Aucun Glistening Gem / nokeep n'a été utilisé.**

**Statut.** Test exécuté : 13 fenêtres d'extraction en A/B (26 appels) et 4 questions de génération (v5-01..v5-04), avec juge. Ce n'est toujours pas l'évaluation RP complète ni le protocole à deux copies.

**Résultats bruts.** [`recall-lab-gemma-results-2026-12-20.json`](recall-lab-gemma-results-2026-12-20.json).

---

## 1. Extraction consciente

Mêmes 13 fenêtres que l'A/B deepseek/GPT-6 Luna, même prompt, mêmes voisins ; seule la génération change de modèle.

| Modèle | Fenêtres | Appels | Événements off | Événements on | `known` | `updates` | Prompt tokens | Completion tokens |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `deepseek-v4.1-flash` | 13 | 26 | 21 | 25 | 0 | 0 | 144 847 | 17 670 |
| `gpt-6-luna` | 2 | 4 | 2 | 3 | 0 | 3 | 20 498 | 5 370 |
| **`gemma-4-31b-it`** | 13 | 26 | 25 | 24 | **0** | **2** | 145 254 | 16 817 |

**Mêmes 2 fenêtres que GPT-6 Luna (30–31 et 92–93) :**

| Modèle | Événements off | Événements on | `known` | `updates` |
|---|---:|---:|---:|---:|
| deepseek | 2 | 4 | 0 | 0 |
| GPT-6 Luna | 2 | 3 | 0 | 3 |
| Gemma 4 IT | 4 | 3 | 0 | 1 |

**Liens `updates` de Gemma :**

- fenêtre 92–93 → `relationship_change` lié à `eb_1797708323799_90_0_yc16h` (Mikan accepte d'abandonner « Maître ») ;
- fenêtre 108–109 → `relationship_change` lié à `eb_1797710071109_106_0_mzelh` (soumission de Chisa).

Les deux liens sont plausibles. Gemma produit donc des `updates`, mais **moins que GPT-6 Luna sur les fenêtres communes** (1 contre 3), et **aucun `known`**.

**Lecture.** Gemma 4 IT est un **candidat viable** pour l'extraction : coût en jetons proche de deepseek, 2 liens `updates` contre 0 pour deepseek, et un événement `on` en moins qu'`off` (25 → 24). Mais :

- ce n'est pas un skip (`known` = 0) ;
- sur les 2 fenêtres communes, GPT-6 Luna reste meilleur pour les liens ;
- l'écart 25 → 24 peut être du bruit de génération, pas un effet mémoire.

---

## 2. Génération

Mêmes 4 questions v5, même prompt, même retrieval dense top 10. GPT-6 Luna avait été bloqué sur v5-03 et v5-04 ; Gemma 4 IT a passé les quatre.

| Question | GPT-6 Luna avec / sans | Gemma 4 IT avec / sans | Filtre Gemma |
|---|---:|---:|---|
| v5-01 — atmosphère | 1 / 1 | 1 / 1 | passe |
| v5-02 — Shiki / Chisa | 2 / 0 | 2 / 0 | passe |
| v5-03 — consigne dans le bus | bloqué | **1 / 0** | passe |
| v5-04 — prise de Shiki | bloqué | **1 / 0** | passe |

**Lecture.**

1. **Gemma 4 IT passe les deux prompts qui bloquaient GPT-6 Luna.** Pour ce chat adulte, c'est un progrès pratique : la génération n'est plus arrêtée par le filtre sur ces questions.
2. **Le bloc mémoire aide** : avec Gemma, 3 questions sur 4 passent de 0 à 1–2 ; v5-01 reste à 1/1.
3. **Ce n'est pas une preuve d'absence de censure** : Gemma 4 IT reste un modèle instruction-tuned de Google, avec une couche de sécurité ; le fournisseur peut filtrer. Il passe ici, pas forcément partout.
4. **Le juge GPT-6 Luna a bloqué sur la réponse explicite de v5-04** ; v5-04 a donc été jugée par Gemma. C'est un biais de méthode à garder en tête.
5. **v5-04 avait `expectedInTop10 = 0/1`** (le retrieval dense n'a pas trouvé le fait attendu) : le score 1 vient d'autres souvenirs, pas du fait cible. Le micro-test de génération ne remplace pas le retrieval mesuré.

---

## 3. Décision

- **Pour la génération sur chat adulte** : Gemma 4 IT est un **bon candidat**, à comparer à GPT-6 Luna sur la voix, l'agence et la cohérence RP — pas seulement sur le fait qu'il ne bloque pas.
- **Pour l'extraction consciente** : Gemma 4 IT est **viable mais pas décisif**. Il produit 2 `updates` sur 13 fenêtres, contre 0 pour deepseek et 3 pour GPT-6 Luna sur 2 fenêtres. `known` reste à 0 pour tous.
- **Ne pas changer les défauts globaux** : garder l'extraction consciente opt-in ; choisir le modèle selon la tâche ; mesurer.
- **`known` reste le point noir** : aucun modèle n'a produit de skip. Il faut un test synthétique (même fenêtre montrée comme mémoire) avant de conclure que le chemin est cassé.
- **Pas de Glistening Gem / nokeep** dans ce test.

---

## 4. Limites

- 13 fenêtres, un chat, un jeu de mémoire ; GPT-6 Luna n'a tourné que sur 2 fenêtres.
- 4 questions de génération, pas de tours RP, pas de revue humaine.
- Prompts de génération reconstruits avec un retrieval dense top 10, sans dédup ni variété.
- Juge différent pour v5-04 (Gemma au lieu de GPT-6 Luna).
- Aucune écriture, aucune collection B, pas de mesure du rappel après extraction.

---

## 5. Prochaine étape

1. **Test synthétique `known`** : repasser une fenêtre déjà stockée avec son propre événement dans le bloc ; vérifier `{"known":"M1"}`.
2. **Protocole complet à deux copies** avec Gemma 4 IT ou GPT-6 Luna, puis Recall Lab v2 `Profile B collection`.
3. **Évaluation RP** avec Gemma 4 IT : 10–20 tours neutres, voix, agence, cohérence, frontières de connaissance, revue humaine.
4. **Comparer les coûts réels** (USD, latence) des deux modèles sur une campagne, pas seulement les jetons.

