# Recall Lab — A/B d'extraction consciente (20 décembre 2026)

**Objet.** Mesurer ce que change **Show stored events to the extractor** sur des fenêtres réelles du chat Sam Ashina : événements produits, skips `known`, liens `updates`, coût en jetons.

**Statut.** Micro-A/B exécuté sur **13 fenêtres** avec le modèle EventBase actuel (`deepseek/deepseek-v4.1-flash-1017`) et **2 fenêtres** avec `openai/gpt-6-luna`. Ce n'est pas encore le protocole complet à deux copies de chat (`Profile B collection`) : aucune écriture n'a été faite, aucune collection B n'a été créée.

**Résultats bruts.** [`recall-lab-extraction-results-2026-12-20.json`](recall-lab-extraction-results-2026-12-20.json).

---

## 1. Méthode

- **Chat** : `Assistant - 2026-12-19@01h09m20s798ms.jsonl` (147 messages).
- **Mémoire** : les 89 événements de la collection Qdrant `...263886d6...`.
- **Extracteur** : la vraie fonction `extractEvents()` de l'extension, avec le prompt d'extraction réel et le vrai modèle.
- **A/B** :
  - **off** : `memory = null` (aucun voisin stocké) ;
  - **on** : voisins choisis par `selectNeighbors` — jusqu'à 3 événements des 2 fenêtres précédentes + jusqu'à 3 événements similaires (recherche dense sur le texte de la fenêtre), jamais postérieurs à la fenêtre.
- **Fenêtres** : 16–17, 20–21, 28–29, 30–31, 32–33, 44–45, 58–59, 64–65, 66–67, 68–69, 70–71, 92–93, 108–109.
- **Modèles** : `deepseek/deepseek-v4.1-flash-1017` (le modèle EventBase actuel) sur les 13 fenêtres ; `openai/gpt-6-luna` sur 30–31 et 92–93.
- **Aucune écriture**, aucune injection, aucun appel de génération. Les tokens sont ceux rapportés par NanoGPT.

---

## 2. Résultats

| Modèle | Fenêtres | Appels | Événements off | Événements on | `known` | `updates` | Prompt tokens | Completion tokens |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `deepseek-v4.1-flash` | 13 | 26 | 21 | 25 | **0** | **0** | 144 847 | 17 670 |
| `gpt-6-luna` | 2 | 4 | 2 | 3 | **0** | **3** | 20 498 | 5 370 |

### Fenêtres détaillées (deepseek)

| Fenêtre | Existant | Off | On | `known` | `updates` | Voisins |
|---|---:|---:|---:|---:|---:|---:|
| 16–17 | 2 | 2 | 1 | 0 | 0 | 3 |
| 20–21 | 2 | 1 | 2 | 0 | 0 | 6 |
| 28–29 | 3 | 1 | 2 | 0 | 0 | 3 |
| 30–31 | 1 | 1 | 3 | 0 | 0 | 3 |
| 32–33 | 2 | 1 | 1 | 0 | 0 | 3 |
| 44–45 | 1 | 1 | 1 | 0 | 0 | 4 |
| 58–59 | 1 | 1 | 1 | 0 | 0 | 5 |
| 64–65 | 2 | 3 | 3 | 0 | 0 | 5 |
| 66–67 | 3 | 2 | 2 | 0 | 0 | 6 |
| 68–69 | 3 | 3 | 3 | 0 | 0 | 6 |
| 70–71 | 3 | 3 | 3 | 0 | 0 | 6 |
| 92–93 | 2 | 1 | 1 | 0 | 0 | 5 |
| 108–109 | 2 | 1 | 2 | 0 | 0 | 5 |

### Fenêtres détaillées (GPT-6 Luna)

| Fenêtre | Existant | Off | On | `known` | `updates` | Voisins |
|---|---:|---:|---:|---:|---:|---:|
| 30–31 | 1 | 1 | 2 | 0 | **2** | 3 |
| 92–93 | 2 | 1 | 1 | 0 | **1** | 5 |

Sur 30–31, les deux événements `on` portent `updates` vers M1 (`dialogue_significant` de 28–29) et M2 (`character_state_change` de 28–29). Sur 92–93, l'événement `on` porte `updates` vers un événement de 78–79. Aucun `known` n'est émis.

---

## 3. Ce que l'A/B établit

1. **Le chemin `known` n'est pas démontré.** Sur 13 fenêtres avec deepseek et 2 avec GPT-6 Luna, aucun événement n'est sauté comme déjà connu. Les fenêtres choisies ne sont peut-être pas de vrais doublons ; mais même les fenêtres à fort recouvrement (30–31, 44–45, 58–59, 92–93, 108–109) n'en produisent pas.
2. **Le chemin `updates` est dépendant du modèle.** DeepSeek v4.1 Flash n'émet aucun lien ; GPT-6 Luna en émet 3 sur 2 fenêtres. Le prompt et le schéma fonctionnent donc, mais le modèle EventBase actuel ne les exploite pas.
3. **Pas de réduction du nombre d'événements.** DeepSeek : 21 → 25 événements (+4) ; GPT-6 Luna : 2 → 3 (+1). La mémoire consciente n'a pas supprimé de doublons dans cet échantillon ; elle a ajouté des liens et quelques événements.
4. **Coût.** Le bloc mémoire ajoute environ **+1 000 jetons d'entrée par fenêtre** avec deepseek (≈ +20 %) et **+750** avec GPT-6 Luna. Les sorties augmentent aussi (liens et événements supplémentaires).
5. **Conséquence produit.** Avec le modèle EventBase actuel, activer `Show stored events to the extractor` n'apporte, sur cet échantillon, ni skip ni lien : c'est un coût sans bénéfice mesuré. Avec un modèle plus fort, les liens `updates` apparaissent ; les skips restent à prouver. Le réglage doit rester **opt-in**, et son activation doit être liée à un modèle qui suit le format.

### Suivi Gemma 4 IT (mêmes 13 fenêtres)

`google/gemma-4-31b-it` a été testé sur les mêmes fenêtres : **0 `known`, 2 `updates`**, 25 événements `off` / 24 `on`, 145 254 jetons d'entrée et 16 817 de sortie. Sur les 2 fenêtres communes avec GPT-6 Luna, Gemma produit 1 lien contre 3 pour Luna. C'est un candidat viable, pas un gain décisif ; `known` reste à 0. Détail : [`recall-lab-gemma-2026-12-20.md`](recall-lab-gemma-2026-12-20.md).

---

## 4. Limites

- 13 fenêtres sur environ 70 ; un chat ; un jeu de mémoire.
- GPT-6 Luna n'a tourné que sur 2 fenêtres ; l'échantillon est trop petit pour généraliser.
- Aucune écriture : on ne mesure pas le rappel après extraction (Recall Lab v2 avec deux collections), ni les faux skips, ni les liens erronés.
- Les fenêtres ne sont pas des copies exactes d'événements stockés ; le chemin `known` mérite un test synthétique (même fenêtre montrée comme mémoire) avant de conclure qu'il est cassé.
- Les résumés varient d'un run à l'autre ; la comparaison off/on est qualitative, pas une vérité externe.

---

## 5. Prochaine étape

1. **Test synthétique `known`** : repasser une fenêtre déjà stockée avec son propre événement dans le bloc mémoire ; vérifier que le modèle émet `{"known":"M1"}`.
2. **Protocole complet à deux copies** : dupliquer le chat, lire A avec le réglage off et B avec on, puis Recall Lab v2 avec `Profile B collection` ; comparer « non stocké » vs « stocké non trouvé », faux skips, liens `updates`, coût.
3. **Choisir le modèle d'extraction** : si le réglage est activé, utiliser un modèle qui émet les marqueurs (GPT-6 Luna sur cet échantillon) ou renforcer le prompt ; mesurer.
4. **Génération** : reste à faire (voir [le protocole](recall-lab-protocol-2026-12-20.md), §4.2).
