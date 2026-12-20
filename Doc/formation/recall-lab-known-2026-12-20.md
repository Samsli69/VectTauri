# Recall Lab — test synthétique `known` (20 décembre 2026)

**Objet.** Vérifier si le chemin de skip `{"known":"M1"}` fonctionne, après 0 `known` sur toutes les fenêtres réelles testées.

**Méthode.** Reprendre une fenêtre déjà stockée (64–65 et 92–93) et la repasser à l'extracteur avec **ses propres événements stockés dans le bloc mémoire**. Contrôle : même fenêtre sans mémoire. Modèles : DeepSeek 1214-uncensored, DeepSeek 1214 base, Gemma 4 IT, GLM 5.3 Flash low. **Aucun Glistening Gem / nokeep.**

**Résultats bruts.** [`recall-lab-known-results-2026-12-20.json`](recall-lab-known-results-2026-12-20.json).

---

## 1. Résultats

| Modèle | Fenêtre | Off | On | `known` | `updates` | Lecture |
|---|---|---:|---:|---:|---:|---|
| DeepSeek 1214-uncensored | 64–65 | 3 | 1 | **2** (M1, M2) | 0 | saute les 2 événements stockés, garde un `location_change` |
| DeepSeek 1214-uncensored | 92–93 | 2 | 2 | 0 | 0 | ne saute pas ; ré-extrait |
| DeepSeek 1214 base | 64–65 | 3 | 0 | **2** (M1, M2) | 0 | saute les 2 |
| DeepSeek 1214 base | 92–93 | 1 | 2 | 0 | 0 | ne saute pas ; ré-extrait |
| Gemma 4 IT | 64–65 | 3 | 3 | 0 | 0 | ne saute pas |
| Gemma 4 IT | 92–93 | 1 | 1 | **1** (M2) | **1** | saute M2 (`character_introduction`) et lie M1 (`relationship_change`) |
| GLM 5.3 Flash low | 64–65 | 2 | 0 | 0 | 0 | sortie vide (0 événement, 0 `known`) |
| GLM 5.3 Flash low | 92–93 | 2 | 0 | **2** (M1, M2) | 0 | saute les 2 |

---

## 2. Ce que ça établit

1. **Le chemin `known` fonctionne.** Ce n'est pas un code mort : DeepSeek 1214 base/uncensored sautent les deux événements de 64–65 ; Gemma saute M2 sur 92–93 ; GLM low saute les deux sur 92–93.
2. **Le comportement dépend du modèle et de la fenêtre.** DeepSeek ne saute pas sur 92–93 ; Gemma ne saute pas sur 64–65 ; GLM low sort une réponse vide sur 64–65. Aucun modèle n'est parfait sur les deux.
3. **Les 0 `known` des fenêtres réelles s'expliquent mieux** : les fenêtres testées ne répétaient pas exactement un événement stocké ; le skip n'était pas cassé. Le mécanisme est disponible, mais il ne se déclenche que quand le modèle juge le contenu déjà connu.
4. **Le cas idéal existe** : Gemma sur 92–93 saute l'événement déjà connu (`character_introduction`) **et** lie l'événement modifié (`relationship_change`) via `updates`. C'est exactement le comportement visé.
5. **`known` + `updates` ne se substituent pas au rappel** : ces marqueurs sont produits à l'extraction ; le rappel n'exploite toujours pas `updates`. Sans consommateur, le bénéfice reste dans le stockage.

---

## 3. Décision

- **La mémoire consciente n'est pas cassée.** Le skip et les liens fonctionnent quand le modèle est adapté et que la fenêtre répète vraiment un souvenir.
- **Mais le gain réel reste à mesurer** : sur les 13 fenêtres réelles, 0 `known` ; sur les 2 fenêtres synthétiques, le skip apparaît selon le modèle. Il faut le **protocole à deux copies** pour savoir si les vraies fenêtres bénéficient du skip.
- **Modèle d'extraction** : DeepSeek 1214 base/uncensored sans thinking est le plus fiable pour `known` sur 64–65 ; Gemma 4 IT est le seul à avoir fait `known` + `updates` sur 92–93 ; GLM low saute sur 92–93 mais sort vide sur 64–65.
- **Ne pas activer par défaut** avant le deux-copies et l'évaluation RP.
- **Prochaine étape prioritaire** : le protocole à deux copies, puis `updates` au rappel.

---

## 4. Limites

- 2 fenêtres, 4 modèles, 1 chat ; test synthétique, pas des fenêtres réelles.
- « Off » et « On » ne sont pas des copies de chat complètes ; aucune écriture.
- `known` est jugé par le modèle, pas par une vérité externe ; un skip peut être un faux skip.
- Aucune revue humaine ; pas de mesure du rappel après extraction.
- GLM low sur 64–65 sort 0 événement et 0 `known` : ce n'est pas un skip, c'est une sortie vide.

---

## 5. Suite

1. **Protocole à deux copies** : A sans mémoire, B avec mémoire, extraction avec DeepSeek 1214-uncensored ou Gemma 4 IT, puis Recall Lab v2 `Profile B collection`.
2. **Exploiter `updates` au rappel** : sinon les liens produits ne changent rien à ce que voit le modèle.
3. **Évaluation RP** : DeepSeek 1214-uncensored thinking vs GLM 5.3 Flash thinking, 10–20 tours, revue humaine.

