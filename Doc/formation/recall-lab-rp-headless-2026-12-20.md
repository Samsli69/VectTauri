# Recall Lab — boucle RP headless A/B (20 décembre 2026)

**Objet.** Faire une vraie boucle RP A/B — pas un test synthétique — avec des tours neufs, en comparant l'extraction **A sans mémoire consciente** et **B avec mémoire consciente**.

**Ce que c'est.** Une **simulation headless** : 6 tours neutres au lycée, générés par `deepseek/deepseek-v4.1-flash-1214-uncensored:thinking`, puis extraits par `deepseek/deepseek-v4.1-flash-1214-uncensored` (sans thinking) dans les deux bras. **Ce n'est pas ta partie TauriTavern** ; le prompt RP complet, le world info et le preset ne sont pas ceux de l'app.

**Résultats bruts.** [`recall-lab-rp-headless-results-2026-12-20.json`](recall-lab-rp-headless-results-2026-12-20.json) (vecteurs retirés).

---

## 1. Méthode

- **Point de départ** : message 68 du chat (après-midi en classe). Les nouveaux tours commencent au message 69.
- **Mémoire initiale** : les **49 événements** stockés dont `source_window_end < 68`.
- **6 tours joueur** (mêmes dans A et B) :
  1. demander à Mikan si elle va bien ;
  2. dire à Shiki de rester près de Sam ;
  3. Chisa demande de rester après la classe ;
  4. promettre à Mikan qu'ils parleront au domaine ;
  5. répéter à Mikan qu'elle peut compter sur Sam ;
  6. demander à Shiki ce qu'elle pense de Chisa.
- **Génération** : narrateur `deepseek/deepseek-v4.1-flash-1214-uncensored:thinking`, scène neutre, 150–250 mots. Le bloc mémoire de génération est un **top 6 cosinus simplifié** (pas le retrieval exact de VectTauri).
- **Extraction** :
  - **A** : `memory = null` (mémoire consciente OFF) ;
  - **B** : voisins = 3 récents + 3 similaires parmi les événements antérieurs et les événements B déjà extraits ; `known`/`updates` capturés.
- **Aucune écriture Qdrant** ; les événements sont en mémoire.

---

## 2. Résultats

| Bras | Événements | `known` | `updates` |
|---|---:|---:|---:|
| A — mémoire consciente OFF | **10** | 0 | 0 |
| B — mémoire consciente ON | **9** | **0** | **0** |

**Détail par tour (B) :**

- B a eu **5 à 6 voisins mémoire** à chaque tour.
- Les bonnes promesses étaient bien dans le bloc : la promesse de la chambre (62–63) apparaît au tour 4 ; la promesse du couloir du tour 4 apparaît au tour 5.
- Malgré ça, **aucun `known`** : les nouveaux tours ajoutaient chaque fois des détails nouveaux (Mikan, Chisa, Shiki, le Hollow, les copies, etc.), donc le modèle ne les a pas jugés « déjà connus ».
- **Aucun `updates`** : aucun fait n'a été présenté comme un remplacement d'un fait antérieur.
- B a produit **1 événement de moins** que A (9 vs 10), mais ce n'est **pas un skip** : `known` = 0. C'est de la variation de génération.

---

## 3. Ce que ça établit

1. **Sur une vraie boucle RP de 6 tours, la mémoire consciente n'a rien déclenché** : 0 skip, 0 lien. Les voisins étaient pourtant présents et pertinents.
2. **Le mécanisme n'est pas cassé** : le test synthétique `known` a montré qu'il fonctionne quand la fenêtre répète exactement un événement. Ici, les tours ne répétaient pas assez exactement.
3. **La valeur réelle dépend de la répétition.** Dans un RP neuf, les tours ajoutent presque toujours du nouveau ; le skip ne se déclenche que si le modèle restate un fait déjà stocké sans rien ajouter. C'est rare.
4. **`updates` n'est pas apparu non plus** : aucun fait n'a été modifié de façon explicite dans ces 6 tours.
5. **Conclusion provisoire** : la mémoire consciente est **utile en laboratoire, rare en RP neuf**. Son gain réel est probablement faible sur des tours normaux ; il faut soit des rappels/remplacements explicites, soit un RP long avec beaucoup de redites.

---

## 4. Limites

- 6 tours, un scénario neutre, un chat ; pas de contenu adulte (choix délibéré pour éviter les filtres).
- Génération et extraction n'utilisent pas le prompt/preset/modèle exacts de TauriTavern.
- Le retrieval de génération est un cosinus top 6 simplifié, pas le retrieval VectTauri.
- Les tours ne sont pas des copies exactes d'événements ; le skip ne pouvait apparaître que si le narrateur restatait un fait.
- Aucune écriture, aucune revue humaine, pas de mesure du rappel après extraction.
- B a 9 événements contre 10 pour A ; l'écart n'est pas un skip.

---

## 5. Suite

1. **Refaire la boucle avec des rappels volontaires** : un tour qui redit exactement une promesse stockée, un tour qui la modifie, un tour qui la nie. C'est le seul moyen de voir `known` et `updates` en RP réel.
2. **Allonger** : 15–20 tours, avec des retours sur des faits antérieurs.
3. **Faire le vrai test TauriTavern** (runbook) sur une partie réelle, avec A/B et le modèle de chat réel.
4. **Décider** : si `known` reste rare et `updates` absent, la mémoire consciente n'apporte presque rien en RP ; elle reste un outil de propreté de stockage, pas une amélioration visible.

