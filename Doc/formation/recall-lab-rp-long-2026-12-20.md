# Recall Lab — boucle RP longue avec rappels volontaires (20 décembre 2026)

**Objet.** Allonger la boucle RP headless à **15 tours** et provoquer des **rappels volontaires** (promesse répétée, promesse modifiée) pour voir si `known` et `updates` se déclenchent dans une vraie boucle.

**Ce que c'est.** Une **simulation headless** : 15 tours neutres au lycée/domaine, générés par `deepseek/deepseek-v4.1-flash-1214-uncensored:thinking`, extraits par `deepseek/deepseek-v4.1-flash-1214-uncensored` (sans thinking) en A (mémoire OFF) et B (mémoire ON). **Ce n'est pas la partie TauriTavern** ; le prompt/preset/world info complets ne sont pas ceux de l'app.

**Résultats bruts.** [`recall-lab-rp-long-results-2026-12-20.json`](recall-lab-rp-long-results-2026-12-20.json) (vecteurs retirés).

> **Mise à jour (20/12, soir).** `updates` est désormais lu au rappel. Une nouvelle boucle sur un scénario neuf de
> 15 tours a produit 9 liens et 8 cibles, toutes résolues par le rappel ; voir
> [`recall-lab-updates-rp-2026-12-20.md`](recall-lab-updates-rp-2026-12-20.md).

---

## 1. Méthode

- **Départ** : message 68 ; nouveaux tours à partir de 69.
- **Mémoire initiale** : 49 événements stockés avec `source_window_end < 68`.
- **15 tours joueur**, dont des rappels volontaires :
  - tour 4 : promesse exacte de la chambre au domaine ;
  - tour 6 : répétition **mot pour mot** de la promesse ;
  - tour 7 : la promesse **change** (maison séparée près du domaine) ;
  - tour 11 : « tu peux compter sur moi » ;
  - tour 14 : « tu n'auras plus à t'excuser d'exister ».
- **Génération** : narrateur DeepSeek 1214-uncensored thinking, scène neutre, 150–250 mots ; bloc mémoire = cosinus top 6 simplifié.
- **Extraction** : A sans mémoire ; B avec 3 récents + 3 similaires (événements antérieurs + événements B déjà extraits).
- **Aucune écriture Qdrant**.

---

## 2. Résultats

| Bras | Événements | `known` | `updates` |
|---|---:|---:|---:|
| A — mémoire consciente OFF | **20** | 0 | 0 |
| B — mémoire consciente ON | **18** | **0** | **1** |

### Le lien `updates` du tour 7

- B a extrait un `promise_or_oath` : « Sam annonce à Mikan que la promesse change : elle n'habitera plus au domaine, mais dans une maison séparée près du domaine. »
- Il porte `updates` vers `eb_1797796576727_75_0_th12v`, l'événement **promesse** extrait au tour 4.
- A a extrait le même changement comme un **nouvel** événement, sans lien.

### Pourquoi 0 `known` malgré les répétitions

- Aux tours 4 et 6, la promesse est répétée exactement dans le message joueur.
- Mais la scène ajoute à chaque fois du **contexte nouveau** : Chisa témoin, la famille de Mikan, la réaction de Shiki, etc.
- Le modèle d'extraction n'a donc pas jugé la fenêtre « déjà connue » ; il a produit un nouvel événement (promesse répétée / dialogue significatif).
- Le test synthétique `known` avait forcé une fenêtre **strictement identique** à un événement stocké ; ici, la fenêtre n'est jamais strictement identique.

---

## 3. Ce que ça établit

1. **`updates` fonctionne en RP réel** : quand un fait change explicitement, B relie le nouvel événement à l'ancien. C'est le premier `updates` observé dans une boucle RP.
2. **`known` reste rare même avec des rappels volontaires** : il faut que la fenêtre entière soit un doublon sans rien de nouveau. En RP, même une promesse répétée amène du contexte nouveau (témoins, réactions, conséquences), donc le modèle ne la saute pas.
3. **La mémoire consciente a donc un intérêt principalement pour `updates`** : tracer les remplacements de faits. Le skip `known` est un outil de propreté de stockage, pas un mécanisme fréquent en RP.
4. **B a 2 événements de moins que A** (18 vs 20) et 1 lien ; ce n'est pas un skip (`known` = 0). L'écart vient de la variation de génération et du lien.
5. **Conséquence produit** : si `updates` n'est pas lu au rappel, l'intérêt réel de la mémoire consciente reste faible. Il faut **exploiter `updates` au rappel** pour que le lien serve à quelque chose.

---

## 4. Limites

- 15 tours, un scénario neutre, un chat.
- Génération et extraction n'utilisent pas le prompt/preset/modèle exacts de TauriTavern.
- Retrieval de génération simplifié (cosinus top 6).
- Les rappels sont dans le message joueur ; le narrateur ajoute du contexte, donc les fenêtres ne sont jamais des doublons stricts.
- Aucune écriture, aucune revue humaine, pas de mesure du rappel après extraction.

---

## 5. Suite

1. **Exploiter `updates` au rappel** : sinon le seul gain observé (1 lien sur 15 tours) ne change rien à ce que voit le modèle.
2. **Tester un `known` en RP réel** : il faudrait un tour où le joueur et le narrateur ne font que répéter un fait stocké, sans aucun contexte nouveau — difficile à obtenir naturellement.
3. **Faire le vrai test TauriTavern** avec le runbook, sur ta partie réelle.
4. **Décider** : si `updates` n'est pas consommé, la mémoire consciente reste un prototype de stockage, pas une amélioration visible du RP.
