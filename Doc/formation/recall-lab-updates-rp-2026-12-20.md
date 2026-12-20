# Recall Lab — boucle RP `updates` et rappel (20 décembre 2026, soir)

**Objet.** Tester sur un scénario neuf la mémoire consciente (A mémoire OFF / B mémoire ON) **et** la nouvelle lecture
de `updates` au rappel, avec des changements explicites de faits (rendez-vous, dette, clé, départ/retour).

**Ce que c'est.** Une **simulation headless** : 15 tours générés par `deepseek/deepseek-v4.1-flash-1214-uncensored:thinking`,
extraits par `deepseek/deepseek-v4.1-flash-1214-uncensored` (sans thinking) en A (mémoire OFF) et B (mémoire ON).
**Ce n'est pas la partie TauriTavern** ; aucun prompt/preset/world info de l'app, aucune écriture Qdrant. Les voisins de
B sont 3 récents + 3 similaires, la similarité étant un recouvrement de mots (pas la recherche d'embeddings réelle). Le
narrateur voit tout l'historique de la conversation, pas le retrieval VectTauri.

**Résultats bruts.** [`recall-lab-updates-rp-results-2026-12-20.json`](recall-lab-updates-rp-results-2026-12-20.json)
(transcript, événements A/B, liens, blocs de rappel, usage).

---

## 1. Méthode

- **Scénario** : Port-Vell, Lina (joueuse), Tomas (aubergiste), Mara (marin). 15 tours, aucun événement antérieur.
- **Fenêtre** : 2 messages (joueur + narrateur), 15 fenêtres, overlap 0.
- **A** : extraction sans mémoire. **B** : extraction avec mémoire (3 récents + 3 similaires).
- **Changements scriptés** : tour 4 rendez-vous déplacé du quai nord au quai sud ; tour 5 dette de dix pièces
  remboursée ; tour 6 Tomas reprend la clé et change le plan du rendez-vous ; tour 7 rendez-vous annulé ; tour 8 clé
  remise à Mara ; tour 10 Mara perd la clé et Tomas charge Lina d'accompagner Mara ; tour 12 Lina reste finalement en
  ville ; tour 13 clé retrouvée sous le quai ; tour 14 clé rendue à Mara.
- **Rappel** : pour chaque cible d'un lien B, `formatRetrievedMemories` est appelé avec le lien, puis avec tous les
  liens retirés, pour isoler l'effet de la lecture.

## 2. Résultats

| Bras | Événements | `known` | `updates` |
|---|---:|---:|---:|
| A — mémoire consciente OFF | **25** | 0 | 0 |
| B — mémoire consciente ON | **29** | 0 | **9** |

- **9 liens, 8 cibles** (la clé initiale a plusieurs branches ; le rendez-vous aussi).
- **0 `known`** : comme dans la boucle longue, chaque scène ajoute du contexte nouveau.
- **Usage** : génération 40 630 prompt + 6 063 completion (15 appels) ; extraction 130 800 prompt + 18 989 completion
  (30 appels) ; total 171 430 prompt + 25 052 completion, 45 appels. Aucun coût USD enregistré.

## 3. Les liens produits par B

| Nouvel événement | Cible | Ce qui change |
|---|---|---|
| T4 (msg 7) rendez-vous déplacé | T1 (msg 1) promesse initiale | quai nord → quai sud |
| T5 (msg 9) dette remboursée | T3 (msg 5) dette | dix pièces rendues |
| T6 (msg 11) `promise_or_oath` : Tomas reprend la clé et impose que Lina attende dehors | T4 (msg 7) rendez-vous déplacé | le plan du rendez-vous change |
| T6 (msg 11) `item_lost` : Lina rend la clé à Tomas | T2 (msg 3) clé acquise | la clé quitte Lina |
| T7 (msg 13) rendez-vous annulé | T4 (msg 7) rendez-vous déplacé | le rendez-vous est annulé |
| T8 (msg 15) `item_lost` : Tomas remet la clé à Mara | T6 (msg 11) clé rendue à Tomas | la clé passe à Mara |
| T12 (msg 23) Lina reste en ville | T11 (msg 21) Lina annonce son départ | le départ est annulé |
| T13 (msg 25) clé retrouvée sous le quai | T10 (msg 19) `promise_or_oath` : Tomas charge Lina d'accompagner Mara | la recherche aboutit |
| T14 (msg 27) clé rendue à Mara | T8 (msg 15) clé remise à Mara | la clé revient à Mara |

Lecture : la **chaîne de possession** de la clé est T2 → T6 `item_lost` → T8 → T14. La **perte** (T10 `item_lost`) n'a
pas d'updater : l'événement « clé retrouvée » (T13) est lié à la **promesse de recherche** (T10 `promise_or_oath`), pas
à la perte. La **promesse de rendez-vous** a deux branches : T1 → T4 → T7 (annulation) et T1 → T4 → T6 `promise`
(changement de plan) ; T6 `promise` et T7 sont deux updaters de T4.

## 4. Le rappel sur les 8 cibles

| Cible | Avec le lien : événements sélectionnés | Résolus | Sans le lien |
|---|---|---|---|
| T1 promesse initiale | T7, T4, T1 | T4, T1 | T1 |
| T3 dette | T5, T3 | T3 | T3 |
| T4 rendez-vous déplacé | T7, T4 | T4 | T4 |
| T2 clé acquise | T14, T8, T6, T2 | T8, T6, T2 | T2 |
| T6 clé rendue à Tomas | T14, T8, T6 | T8, T6 | T6 |
| T11 départ | T12, T11 | T11 | T11 |
| T10 promesse de recherche | T13, T10 | T10 | T10 |
| T8 clé remise à Mara | T14, T8 | T8 | T8 |

**Les 8 cibles sont résolues.** Sans le lien, chaque cible est seule ; avec le lien, le rappel tire la chaîne jusqu'à
l'événement le plus récent et marque les deux extrémités. Exemple sur T1 :

```text
# Event 1  message_order: 1   superseded_by: msg 13
# Event 2  message_order: 7   superseded_by: msg 13   updates: msg 1
# Event 3  message_order: 13  updates: msg 7
```

Sur T4 (le rendez-vous déplacé), T1 n'est pas dans le bloc ; la marque porte donc son résumé :

```text
# Event 1  message_order: 7   superseded_by: msg 13
          updates: msg 1 — Lina promet à Tomas de le retrouver sur le quai nord à l'aube. …
# Event 2  message_order: 13  updates: msg 7
```

Deux effets déjà prévus se voient sur les blocs réels :

- **`changed_since` est supprimé** sur un événement qui a un `superseded_by` ; dans le bloc « sans lien », T2 et T6
  gardent `changed_since: msg 27 (may be outdated)`.
- **Le résumé de repli** apparaît quand la cible n'est pas dans le bloc (T4 ci-dessus, T6 et T8 de la chaîne clé).

## 5. Ce que ça établit

1. **`updates` se déclenche en RP neuf quand les changements sont explicites** : 9 liens en B contre 0 en A, 0 `known`.
   Le scénario a été construit avec des changements volontaires ; le nombre de liens n'est pas comparable à la boucle
   longue (1 lien), mais il montre que le mécanisme suit les changements.
2. **La lecture au rappel fonctionne sur des événements réels** : 8 cibles sur 8 résolues, chaînes suivies, marques
   posées, `changed_since` supprimé, résumé de repli quand la cible manque.
3. **Le graphe `updates` est celui du modèle d'extraction, pas une vérité** : la perte de la clé n'est pas liée à la
   clé retrouvée, et T4 a deux branches. Le rappel suit la branche la plus récente ; il ne répare pas les liens
   manquants.
4. **Le skip `known` reste rare** : 0 sur 15 tours, même avec des répétitions et des changements.

## 6. Limites

- **Branches multiples** : quand une cible a plusieurs updaters (T4 : T6 `promise` et T7 ; T2 : T6 `item_lost` et
  d'autres), le rappel ne suit que la branche la plus récente. La branche « perte/recherche » de la clé n'est pas
  montrée quand on part de T2 ; la branche « changement de plan » de T4 n'est pas montrée quand on part de T1.
  C'est la limite « plusieurs updaters → le plus récent » de la spec.
- **Couverture d'extraction** : T10 `item_lost` (clé perdue) n'a pas d'updater ; T13 est lié à la promesse de
  recherche. Le rappel ne peut utiliser que les liens écrits.
- **Transcript** : au tour 14, le narrateur contredit la position de la clé (Tomas la tire de sa poche) ; le message
  joueur et le lien T14 → T8 restent cohérents. Le narrateur ne suit pas le retrieval VectTauri.
- **Simulation** : voisins par recouvrement de mots, pas par embeddings ; pas de prompt/preset/world info TauriTavern ;
  aucun Qdrant ; une seule exécution, un seul scénario, un seul modèle.
- **0 `known`** : le skip n'est pas testé ici ; il l'a été par le test synthétique `known`.

## 7. Suite

1. **TauriTavern A/B** : deux chats jumeaux, `Show stored events` OFF en A / ON en B, mêmes messages ; mesurer
   l'effet RP (cohérence, voix, frontières, contradictions).
2. **Branches multiples** : montrer toutes les branches d'une cible, ou choisir la branche la plus récente *et* la plus
   pertinente ; aujourd'hui, la perte/recherche de la clé est invisible depuis la clé initiale.
3. **Couverture d'extraction** : tester si un modèle ou un prompt mieux guidé lie la perte et la retrouvaille, et la
   re-promesse du tour 9 (non liée dans ce run).
4. **Recall Lab** : un dataset réel avec `staleEventIds` sur une collection qui contient des liens, pour mesurer
   `resolvedStaleInjectedIds` et la fausse supersession en conditions réelles.
