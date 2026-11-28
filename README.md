# VectTauri — mémoire EventBase pour TauriTavern

> Fork de **VectFox alpha 3.6.276**, adapté à TauriTavern. VectTauri conserve les fonctionnalités de VectFox et ajoute un transport Similharity intégré, le Qdrant direct, Story State, Core Facts et Last retrieval.
>
> L’objet public reste nommé `VectFox` et les événements gardent le préfixe `vectfox_*` : c’est un choix de compatibilité pour les extensions qui utilisent déjà l’API publique de VectFox.

---

## Ce que fait VectTauri

VectTauri stocke des événements structurés extraits des conversations par un LLM, puis retrouve les événements utiles à chaque réponse.

Un événement contient notamment :

```text
event_type, importance, summary, DateTime,
cause, result, characters, locations, items, concepts,
keywords, open_threads, should_persist
```

La recherche combine :

- similarité dense ;
- correspondance de mots BM25 ;
- filtres sur les métadonnées ;
- importance et fraîcheur.

Les événements retenus sont injectés dans le prompt. Les ajouts VectTauri complètent cette mémoire avec une note de situation actuelle, des événements épinglés et une trace de la dernière récupération.

---

## Fonctionnalités intégrées de VectFox alpha

- **EventBase** : extraction d’événements structurés par fenêtres de messages, avec relecture partielle et reprise.
- **Agent Mode** : planificateur LLM qui ajoute des recherches sous plusieurs angles. Nécessite Qdrant ; désactivé pendant StoryArc.
- **StoryArc** : fils narratifs chronologiques, liens entre événements, graphe interactif, fusion et séparation d’entités.
- **LoreBase** : sélection des entrées de lorebook, révision des passages, génération de clés et vecteurs, plusieurs sélections par livre et tester.
- **Entity-Lore** : entrées de lorebook pour les personnages, générées depuis EventBase et StoryArc.
- **Summarizer Injection** : injection garantie des événements récents, avec ghosting et batching pour le cache de prompt.
- **Hybride A1/A2/A3** : Standard avec BM25 côté extension, ou Qdrant avec sparse vectors, RRF et rerank formula côté serveur.
- **Public API** : `globalThis.VectFox`, événements versionnés et lecture incrémentale d’EventBase pour les autres extensions.
- **GUI-DNA** : panneau Action, Core, ChatHistory, AutoSync, WorldInfo, RAG, AgentMode, StoryArc et PublicAPI.
- **Reply Lore** : affichage des entrées de lore utilisées dans la dernière réponse.

---

## Ajouts propres à VectTauri

### Transport intégré

Aucun plugin Node Similharity, Node.js, Termux ou serveur supplémentaire n’est nécessaire. Les URLs `/api/plugins/similharity/*` sont servies dans le WebView :

- Standard/Vectra utilise `/api/vector/*` du moteur Rust de TauriTavern ;
- Qdrant utilise le REST direct ;
- toutes les autres requêtes passent par le `fetch` d’origine de l’hôte.

### Qdrant direct

Le backend Qdrant local est pris en charge de bout en bout :

- collections séparées ou `vecttauri_main` ;
- sparse vectors `text_sparse`, RRF et formula rerank Qdrant ≥ 1.13 ;
- métadonnées, hashes épinglés et sentinelle du tokenizer ;
- clés et livres LoreBase ;
- numéros de changement et journal des suppressions.

### Story State

Une note courte décrit la situation actuelle : où et quand, qui est présent, les objectifs et les fils ouverts. Elle est injectée à chaque réponse et mise à jour après les runs EventBase.

Carte **ChatHistory → Story State** :

- activation et verrou ;
- intervalle de mise à jour ;
- limites de caractères et de tokens ;
- **Update now**, **Rebuild from whole chat**, **Clear note**.

### Core Facts

Les événements épinglés sont injectés dans un bloc séparé, sans passer par le Top-K.

- Curseur **ChatHistory → EventBase retrieval → Core facts to inject** : `0` désactive le bloc.
- Dans **Database Browser → Chunk Visualizer**, ouvrez un événement puis **Pin** ou **Unpin**.
- Les épingles sont stockées dans `pinnedEventHashes` dans les métadonnées de collection.

### Last retrieval

Le bouton **Last retrieval** de ChatHistory affiche :

- la requête utilisée ;
- le backend et le mode de rerank ;
- les événements injectés ;
- les événements écartés et la raison du rejet.

L’inspecteur est actif tant que `eventbase_inspector_enabled` n’est pas `false`.

---

## Installation dans TauriTavern

1. Ouvrir **TauriTavern → Extensions → Install Extension**.
2. Coller l’URL :

```text
https://github.com/Samsli69/VectTauri.git
```

3. Ouvrir VectTauri depuis le panneau Extensions.
4. Configurer le moteur ci-dessous.


Utilisez exactement l’URL Git ci-dessus. Une URL de page GitHub (`.../tree/main`) ou un ancien dossier d’extension peut laisser un install sans `index.js` ; le WebView reçoit alors du HTML au lieu du JavaScript :

```text
Extension "VectTauri" failed to load: TypeError: 'text/html' is not a valid JavaScript MIME type
```

Si l’erreur apparaît, désactivez puis supprimez l’ancienne extension, vérifiez que le dossier installé contient `manifest.json`, `index.js` et `vecttauri.css`, puis réinstallez depuis l’URL `.git`.

Il n’y a rien à installer côté serveur pour VectTauri.

---

## Configuration rapide

1. **Core → Vector backend**
   - **Standard** pour une petite conversation ;
   - **Qdrant** pour les grandes conversations.

2. **Qdrant local**
   - Host : `127.0.0.1`
   - Port : `6333`
   - Presser **Test connection**.
   - VectTauri a été validé contre Qdrant `1.20.2`.

3. **Core → Embedding**
   - Choisir un provider ou un profil TauriTavern ;
   - ne pas changer de modèle après la première vectorisation d’une collection.

4. **Core → EventBase model**
   - Choisir le modèle LLM qui écrit les événements.

5. **ChatHistory → CJK tokenizer**
   - Choisir la langue avant la première vectorisation.
   - Un changement ultérieur impose de recréer la collection.

6. **Action → Vectorize content → Chat → Vectorize**
   - Construit la première collection.

7. **AutoSync → Auto-sync this chat**
   - Maintient la collection à jour, ou utiliser **Sync chat** manuellement.

---

## Utilisation des fonctions avancées

| Page | Usage |
|---|---|
| **ChatHistory** | Top-K, importance minimale, seuil de similarité, format d’injection, Story State, Core Facts et Last retrieval. |
| **AutoSync** | Nombre de tours par run et relecture d’une plage de messages. |
| **AgentMode** | Planificateur optionnel, avec modèle dédié ou hérité d’EventBase. |
| **StoryArc** | Activer le mode, générer les liens, ouvrir LinkGraph et gérer les entités. |
| **WorldInfo → LoreBase** | Choisir les entrées, générer clés et vecteurs, tester les décisions. Utiliser **High Accuracy**. |
| **WorldInfo → Entity-Lore** | Générer les entrées de personnage à partir des événements. |
| **RAG** | Préfixe de contexte et balise XML autour de la mémoire injectée. |
| **Database Browser** | Collections, chunks, clés/vecteurs LoreBase, liens StoryArc, Pin/Unpin. |
| **PublicAPI** | À activer seulement pour les extensions qui consomment `globalThis.VectFox`. |

Voir aussi [Doc/lorebase-choose-entries.md](Doc/lorebase-choose-entries.md) et [Doc/public-api.md](Doc/public-api.md).

---

## Anciennes collections

VectTauri conserve les collections créées par les anciennes versions :

- `vf_lorebook_...` : anciens lorebooks vectorisés par Semantic World Info ;
- `vf_character_...`, `vf_document_...` et types `url`, `wiki`, `youtube`, `file` : ancienne vectorisation ChunkBase.

Elles restent visibles dans le Database Browser et ne sont **pas supprimées automatiquement** au démarrage. Les collections actives sont :

- `vf_eventbase_...` : mémoire de chat ;
- `vf_archiveevent_...` : archives ;
- `vf_lorebase_...` : vecteurs LoreBase.

---

## Limites actuelles

- **Qdrant Cloud** n’est pas activé : le WebView ne lit pas la clé enregistrée dans TauriTavern. Aucune clé n’est extraite du gestionnaire de secrets.
- **LoreBase Fast and Cheap [Jev]** fonctionne dans VectTauri sur un profil OpenRouter ou Custom lorsque la clé a été collée dans une boîte de clé VectTauri (copie conservée localement dans le store d’extension TauriTavern) ou exposée par l’hôte. Les clés enregistrées avant cette mise à jour doivent être recollées une fois dans la boîte de clé VectTauri (l’hôte ne renvoie que la version masquée).
- **Embeddings OpenRouter / OpenAI-compatible (Custom, vLLM, ex. NanoGPT) avec Qdrant** fonctionnent de la même façon après avoir collé la clé une fois dans la boîte correspondante (**Core → Embedding**, boîte OpenRouter ou vLLM). Seul `transformers` (et les clés OpenRouter absentes) répond encore `501` sur `/get-embedding` et `/batch-embeddings`.
- Aucun module Rust n’est fourni dans cette extension.
- Les tests GUI-DNA nécessitant un checkout `mvu-helper` sont ignorés quand ce dépôt voisin est absent.

---

## Vérification

```bash
npm test
```

Dernier résultat observé :

```text
263 suites passées, 1 ignorée
4194 tests passés, 6 ignorés
```

Qdrant local a également été validé avec un cycle création → insertion → recherche → suppression sur une collection temporaire.

---

## Crédits

- **KritBlade** — VectFox et Similharity, dont VectTauri reprend l’architecture et les fonctionnalités.
- **Coneja Chibi** — VectHare, projet initial.
- **Darkatse** — TauriTavern.
- **Lunarcade Digital / Samsli69** — adaptation VectTauri.

Voir le fichier [LICENSE](LICENSE) pour les conditions.
