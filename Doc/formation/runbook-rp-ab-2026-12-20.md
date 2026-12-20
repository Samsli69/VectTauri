# Runbook — RP A/B mémoire consciente (TauriTavern, 20 décembre 2026)

**But.** Faire une vraie partie A/B avec `Show stored events to the extractor` **OFF** (copie A) puis **ON** (copie B), sans changer autre chose, et comparer les événements, les réponses et le ressenti.

**Durée.** ~45–60 min hors lecture des fenêtres ; la lecture initiale peut coûter quelques centaines de milliers de jetons.

**Règle d’or.** Une seule variable change entre A et B : **Show stored events to the extractor**. Même modèle EventBase, même modèle de chat, mêmes réglages, mêmes messages joueur.

---

## 0. Avant de toucher à quoi que ce soit

1. **Exporte le chat actuel** (ou duplique-le pour garder l’original intact). Le chat de référence est `Assistant - 2026-12-19@01h09m20s798ms` (147 messages).
2. **Note les réglages actuels** : le rapport Recall Lab contient désormais un snapshot (`settings`, `settingsHash`, `datasetHash`, `environment`). Vérifie-le après chaque run.
3. **Ne touche pas à la collection existante** (89 événements). Les copies auront leurs propres collections.
4. **Ne change pas** : backend Qdrant, embedding `qwen/qwen3-embedding-8b`, fenêtre 2, etc.

---

## 1. Créer les deux profils de connexion

Dans **TauriTavern → API Connections** :

### Profil EventBase — extraction

- **Provider / API** : `Custom (OpenAI-compatible)` ou profil NanoGPT
- **API URL** : `https://api.nano-gpt.com/api/v1/`
- **Model** : `deepseek/deepseek-v4.1-flash-1214-uncensored`
- **Clé** : ta clé NanoGPT
- **Nom** : `DS-1214-uncensored — EventBase`

> **Pas de `:thinking`** pour l’extraction : il tronque à 4 096 jetons et prend 32–43 s/appel.

**Fallback** si tu ne veux pas créer ce profil : utilise le profil **GEMMA 4** (`google/gemma-4-31b-it`), déjà présent. Mais utilise **le même** modèle dans A et B.

### Profil Chat — génération

- **API URL** : `https://api.nano-gpt.com/api/v1/`
- **Model** : `deepseek/deepseek-v4.1-flash-1214-uncensored:thinking`
  **ou** `z-ai/glm-5.3-flash` (thinking par défaut)
- **Nom** : `DS-1214-uncensored thinking — Chat` (ou `GLM-5.3-Flash — Chat`)

> Les deux ont fait **2/2/2** sur v5-02/03/04 et ne bloquent pas sur ce chat. Choisis-en **un** et garde-le pour A et B.

---

## 2. Figer les réglages VectTauri

Dans VectTauri, sélectionne **Advanced** dans la barre latérale (sinon certains réglages sont cachés).

### Core → EventBase model

- **Profil** : `DS-1214-uncensored — EventBase`
- **Test connection** : doit être vert.
- **Reasoning effort** : `Model default` (ou `Low` si proposé ; le modèle sans `:thinking` ne raisonne pas).
- **Send temperature** : laisse tel quel (0,2).

### Core → Retrieval

| Réglage | Valeur |
|---|---|
| Skip visible events | `0` |
| **Dedup window gap** | **`10`** |
| **Dedup content similarity** | **`0`** |
| Anchor boost | `0,20` |
| **Event variety** | **`0,15`** |
| Search pieces | `4` |
| **Re-rank in Qdrant** | **ON** |
| Retrieval timeout (ms) | valeur actuelle |

### ChatHistory → EventBase extraction

| Réglage | Valeur |
|---|---|
| **Max events** | `3` |
| **Max output tokens** | `2048` |
| **Extraction timeout (ms)** | `60000` |
| Wait for each batch | OFF |
| Prompt | vide |

### ChatHistory → EventBase re-rank weights

| Poids | Valeur |
|---|---|
| Cosine | `0.707` |
| Importance | `0.05` |
| Persist | `0.193` |
| Recency | `0.05` |

### ChatHistory → EventBase retrieval

| Réglage | Valeur A | Valeur B |
|---|---|---|
| **Events per reply** | `10` | `10` |
| Min importance to retrieve | `1` | `1` |
| Similarity threshold | `0` | `0` |
| Injection format | DenseText | DenseText |
| Automatic context profile | ON | ON |
| Scene-based memory budget | ON | ON |
| Recall open threads | ON | ON |
| Recall by date | ON | ON |
| Character state hints | ON | ON |
| Character evolution | ON | ON |
| **Show stored events to the extractor** | **OFF** | **ON** |
| Mark outdated events | ON | ON |
| Presence hints | ON | ON |
| Core facts to inject | `0` | `0` |
| Shared memory budget | OFF | OFF |
| Adaptive memory budget | OFF | OFF |
| Shorten exact lore copies | OFF | OFF |
| Compress older StoryArc events | OFF | OFF |
| Preview memory before replies | OFF | OFF |
| Split memory between blocks | OFF (désactivé) | OFF |

### ChatHistory → Roleplay memory

- **Memory tiers** : ON
- **Consolidate overlapping memories** : ON
- **Sensory memory** : OFF
- **Strict branch isolation** : OFF
- **Memory profiles** : laisse vide / inchangé ; un profil actif pourrait changer les compteurs.

### AutoSync

- **Auto-sync new chats** : ON (déjà actif chez toi)
- **Auto-sync this chat** : à activer sur A et B **après** la lecture initiale, pour que les nouveaux tours soient lus une fenêtre à la fois.

### Action → Console verbosity

- Passe à **Verbose** pour la copie B : tu verras les lignes de skip et le résumé `K skipped as already known, L linked as updates`.

---

## 3. Dupliquer le chat

Dans TauriTavern, ouvre la **liste des chats / gestion des chats** et utilise **Duplicate** (ou **Duplicate chat** ; selon la version, l’entrée peut s’appeler *Clone*).

**Si tu ne trouves pas l’option :** exporte le JSONL du chat, puis importe-le deux fois sous deux noms.

Renomme-les :

- **A — mémoire consciente OFF**
- **B — mémoire consciente ON**

Vérifie que les deux copies ont **le même nombre de messages** (147) et le même dernier message.

### Variante — démarrer un nouveau RP au lieu de dupliquer

Si tu veux tester sur un **nouveau RP**, ce n’est pas « un » chat avec tous les réglages : c’est **deux chats jumeaux**.

1. Crée **deux nouveaux chats** A et B avec la **même carte**, le **même greeting**, le **même preset** et le **même modèle de chat**.
2. Garde **Auto-sync new chats** ON : la lecture démarrera au premier message, **une fenêtre à la fois** (c’est le mode le plus fidèle pour la mémoire consciente).
3. **A** : `Show stored events to the extractor` **OFF** → joue 10–20 tours.
4. **B** : `Show stored events to the extractor` **ON** → joue **exactement les mêmes** 10–20 tours.
5. Compare les événements, les `known`, les `updates` et les réponses.

**Important :** un nouveau RP a besoin de **plusieurs tours** avant que `known`/`updates` puissent apparaître : il faut d’abord que des événements soient stockés, puis qu’une fenêtre suivante les répète ou les modifie. 5–10 tours suffisent pour le **ressenti RP**, mais 10–20 tours sont plus sûrs pour voir la mémoire consciente travailler.

**Un seul chat avec `Show stored events` ON n’est pas un A/B.** Tu n’auras rien à comparer : il te faut A (off) et B (on), mêmes messages joueur, même modèle.

---

## 4. Copie A — lecture initiale

1. Ouvre **A — mémoire consciente OFF**.
2. Vérifie que **Show stored events to the extractor** est **OFF**.
3. **Action → Vectorize content → Chat**.
4. Clique **Estimate full read** (aucun événement écrit).
5. Clique **Vectorize** et laisse finir.
6. Vérifie :
   - **Action → Backend health → Check coverage** : couverture 100 % ;
   - **Action → Database Browser** : nombre d’événements de la collection A.
7. Active **AutoSync → Auto-sync this chat** sur A.

> **Ne pas utiliser Read again** : il relit sans le bloc mémoire.

---

## 5. Copie B — lecture initiale

1. Ouvre **B — mémoire consciente ON**.
2. Active **Show stored events to the extractor**.
3. **Action → Vectorize content → Chat** → **Estimate full read** → **Vectorize**.
4. Vérifie la couverture et le nombre d’événements.
5. Active **AutoSync → Auto-sync this chat** sur B.

**Point important :** une lecture **Vectorize Content** lit plusieurs fenêtres en parallèle ; les fenêtres lues côte à côte ne se voient pas. Pour donner sa chance à la mémoire consciente sur toute la lecture, tu peux à la place activer **Auto-sync** dès le départ sur A et B : il lit **une fenêtre à la fois** et voit tous les événements précédents. C’est plus lent, mais plus fidèle à l’usage réel.

**Ne pas utiliser Read again** pour B : il ignore le bloc mémoire.

---

## 6. Jouer les mêmes tours dans A et B

1. Écris **à l’avance** 5–10 messages joueur (ou 5–10 tours) que tu vas envoyer aux deux copies.
2. Envoie-les à **A**, avec le modèle de chat choisi.
3. Envoie **exactement les mêmes** à **B**, avec le même modèle de chat.
4. Ne change pas de modèle, de température ou de réglage entre A et B.

> Les réponses seront différentes : c’est le but. Ce qui doit être comparable, c’est le **même joueur, mêmes messages, même modèle**.

---

## 7. Comparer

### Extraction

- Nombre d’événements A vs B.
- `known` : événements sautés (console verbose, ou Database Browser).
- `updates` : liens créés.
- Doublons restants.
- Coût / latence de lecture.

### RP

Compare les réponses côte à côte :

- **mémoire** : les promesses, les noms, les lieux, les relations sont-ils justes ?
- **contradictions** : B évite-t-il mieux les faits périmés ?
- **frontières de connaissance** : qui sait quoi ? B est-il plus juste ?
- **voix / agence** : le narrateur reste-t-il lui-même ?
- **répétition / lourdeur** : B est-il plus redondant ou plus lourd ?

### Recall Lab v2 (optionnel, chiffré)

Pour un test chiffré, il faut un **dataset étiqueté sur la collection A** (les `event_id` de A). Le dataset v5 existant est étiqueté sur l’ancienne collection de 89 événements ; il ne s’applique pas à une nouvelle extraction.

Si tu crées ce dataset :

1. Ouvre **A**.
2. **Action → Checks → Recall Lab → Open Recall Lab**.
3. Charge le dataset étiqueté sur A.
4. **Profile B collection** : sélectionne la collection de **B**.
5. Lis **Not stored** vs **Stored, not found** et les quasi-manqués.

---

## 8. Critères de décision

- **B gagne** si : moins de doublons, aucun fait perdu, moins de contradictions, meilleure continuité, coût acceptable.
- **B perd** si : des faits disparaissent (`known` à tort), plus de contradictions, réponses plus lourdes, coût/latence disproportionnés.
- **Égalité** : ne pas activer par défaut ; garder opt-in.
- **Rappel** : un gain sur 5–10 tours n’est pas une preuve universelle ; refais le test sur un autre chat avant de changer les défauts.

---

## 9. Erreurs à éviter

- Changer **plusieurs** réglages entre A et B.
- Utiliser **Read again** pour B.
- Mettre **`gap 2`**, **`top-k 6`**, **`variété 0`** ou **`dedup 0.92`** pendant l’A/B.
- Mettre **`:thinking`** sur le modèle EventBase.
- Utiliser **Muse Ember 1.1** (thinking obligatoire, extraction tronquée, génération adulte bloquée).
- Utiliser **Glistening Gem / nokeep**.
- Comparer A et B avec des messages joueur différents ou un modèle de chat différent.
- Oublier de vérifier le **snapshot** du rapport (la différence `eventbase_memory_aware_extraction: false/true` doit y être).

---

## 10. Ce que tu peux m’envoyer

- les deux rapports / snapshots ;
- le nombre d’événements A/B ;
- les lignes console `K skipped as already known, L linked as updates` ;
- 2–3 réponses A/B qui montrent une différence ;
- le dataset Recall Lab v2 si tu l’as créé.

Je te fais ensuite la comparaison et la recommandation.
