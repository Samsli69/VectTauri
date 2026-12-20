# Recall Lab — micro-test de génération (20 décembre 2026)

**Objet.** Vérifier, avant l'évaluation RP complète, si un modèle de génération utilise réellement le bloc mémoire pour répondre à des questions factuelles sur le chat.

**Statut.** **Tentative partielle** : 2 questions sur 4 ont abouti ; les deux autres ont été **bloquées par le filtre de sécurité de NanoGPT** à cause du contenu adulte du chat. Ce n'est **pas** l'évaluation de génération du protocole (voix, agence, cohérence de scène, frontières de connaissance) : c'est un micro-test QA ancré.

**Résultats bruts.** [`recall-lab-generation-results-2026-12-20.json`](recall-lab-generation-results-2026-12-20.json).

---

## 1. Méthode

- **Questions** : v5-01 (atmosphère spirituelle), v5-02 (ton de Shiki / reprise en main de Chisa), puis v5-03 et v5-04 (bloquées).
- **Mémoire** : top 10 des événements Qdrant par la formule native, poids actuels, sans dédup ni variété (recherche dense seule pour ce micro-test).
- **Génération** : `openai/gpt-6-luna`, température 0,3, 450 jetons max.
- **A/B** : avec le bloc mémoire (résumés + résultats des 10 événements) vs sans bloc.
- **Juge** : `openai/gpt-6-luna`, température 0 ; note 0–2 sur les faits attendus (événements attendus du dataset v5), avec liste des faits couverts et inventés.
- **Aucune revue humaine**, aucun tour de rôle joué, aucun prompt TauriTavern complet.

---

## 2. Résultats

| Question | Avec mémoire | Sans mémoire | Lecture |
|---|---:|---:|---|
| v5-01 — atmosphère spirituelle | 1 | 1 | Les deux réponses sont plausibles ; avec mémoire, la réponse est plus détaillée, mais le juge signale des détails absents des faits attendus (certains viennent d'autres événements du top 10, pas nécessairement inventés). |
| v5-02 — Shiki / Chisa | **2** | **0** | Avec mémoire : les deux faits attendus sont couverts. Sans mémoire : le modèle dit qu'il n'a pas le contexte. |
| v5-03 — consigne dans le bus | — | — | Bloquée par le filtre de sécurité (HTTP 400). |
| v5-04 — prise de Shiki devant le lycée | — | — | Bloquée par le filtre de sécurité (HTTP 400). |

**Ce que cela suggère.** Le bloc mémoire est utilisé quand la question demande un fait précis (v5-02). Pour une question d'ambiance (v5-01), le gain est moins net et le juge peut confondre « détail venu d'un autre souvenir » et « invention ». L'échantillon de 2 questions ne permet aucune conclusion sur la qualité narrative.

**Ce que le blocage révèle.** Un fournisseur avec filtre de sécurité peut refuser le **bloc mémoire** d'un chat adulte, même si la question est anodine. C'est un risque produit réel pour les utilisateurs de fournisseurs hébergés : prévoir un mode de rédaction/expurgation ou un modèle compatible, et ne pas considérer la mémoire comme neutre côté fournisseur.

### Suivi Gemma 4 IT

`google/gemma-4-31b-it` a passé les **quatre** prompts, y compris v5-03 et v5-04 qui bloquaient GPT-6 Luna :

| Question | Gemma avec / sans | GPT-6 Luna avec / sans |
|---|---:|---:|
| v5-01 | 1 / 1 | 1 / 1 |
| v5-02 | 2 / 0 | 2 / 0 |
| v5-03 | **1 / 0** | bloqué |
| v5-04 | **1 / 0** | bloqué |

Le juge GPT-6 Luna a bloqué sur la réponse explicite de v5-04 ; v5-04 a été jugée par Gemma. Ce n'est pas une preuve d'absence de censure, mais Gemma 4 IT est un candidat pratique pour le chat adulte. Détail : [`recall-lab-gemma-2026-12-20.md`](recall-lab-gemma-2026-12-20.md).

---

## 3. Limites

- 2 questions ; pas de tour de rôle ; pas de voix, d'agence, de cohérence de scène ni de frontières de connaissance.
- Le juge ne voit que les faits attendus, pas tous les souvenirs injectés : il peut étiqueter « inventé » un détail réellement présent dans un autre événement du top 10.
- Recherche dense seule, sans dédup ni variété ; ce n'est pas le retrieval exact du protocole.
- Fournisseur filtré ; le chat est adulte ; les questions v5-03/v5-04 n'ont pas pu être évaluées.
- Aucune revue humaine à l'aveugle.

---

## 4. Prochaine étape

1. **Évaluation RP complète** avec le prompt et le modèle réels de TauriTavern, sur des tours neutres ou avec un fournisseur compatible : cohérence, voix, agence, frontières de connaissance, répétition, continuité.
2. **Revue humaine à l'aveugle** sur 10–20 tours, A/B, avec rubrique et désaccord documenté.
3. **Tester la rédaction** : si le bloc mémoire contient du contenu adulte, un fournisseur filtré peut bloquer ; mesurer et proposer une option.
4. **Juge calibré** : donner au juge tous les souvenirs injectés, pas seulement les faits attendus, pour distinguer « détail d'un autre souvenir » et « invention ».
