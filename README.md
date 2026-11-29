# VectTauri — mémoire EventBase pour TauriTavern

> Fork de **VectFox alpha 3.6.276**, adapté à TauriTavern. VectTauri conserve les fonctionnalités de VectFox et ajoute un transport Similharity intégré (à parité avec Similharity-Plugin-Dev `7927b32`), le Qdrant direct, les embeddings et Jev appelés depuis le WebView, Story State, Core Facts et Last retrieval.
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

Portés depuis `vectfox/alpha` après le rebase :

- **Entity-Lore** : une exécution à la fois (un run EventBase terminé pendant une exécution en relance une après), entrées nouvelles, rattrapées ou réécrites, 3 à la fois et les plus riches en événements d’abord ; un nom lié par la vérification de nom à une entrée existante réutilise cette entrée ; rattrapages et réécritures passent par la sauvegarde LoreBase (vecteurs puis clés réécrits).
- **Chunk Visualizer** : modification du texte ou des champs d’un événement par une route unique (`eventbase-event-edits.js`) partagée avec l’API publique ; les liens StoryArc écrits après la lecture sont conservés ; un événement supprimé entre-temps est signalé sans perdre la modification.
- **Ordre des écritures EventBase** (`eventbase-write-turns.js`) : par collection, une modification de texte s’exécute seule et les écritures de champs (liens StoryArc, importance…) attendent leur tour, pour qu’aucune ne soit écrasée.
- **Public API, groupe `eventBase`** : flux des événements et suppressions d’une collection, collections du chat ouvert, modification et suppression d’un événement. Chaque écriture d’une autre extension attend l’accord de l’utilisateur (une question par extension et par groupe d’écritures, pour le chargement de la page ; **Suppress all warnings** les saute). Écritures disponibles sur Qdrant uniquement (`backend-unsupported` ailleurs).

Deuxième passe depuis `vectfox/alpha` (3.6.281 → 3.6.295) :

- **Slash commands** pour les Quick Replies et les scripts : `/vf-search` (les souvenirs qu’EventBase donnerait à l’IA, pour le texte de votre choix, dans une variable à placer où vous voulez, par exemple dans l’Author’s Note), `/vf-status`, `/vf-enable`, `/vf-sync`, `/vf-vectorize` et `/vf-browser`. Détails et exemples : [Doc/slash-commands.md](Doc/slash-commands.md).
- **Search memory on each reply** (page Core, carte Retrieval) : désactivé, une réponse ne lance plus de recherche EventBase et les souvenirs ne vont que là où `/vf-search` les place. Summarizer, Core Facts, Story State et ghosting gardent leurs propres interrupteurs.
- **Public API, écritures LoreBase et Entity-Lore** : les autres extensions peuvent lire les livres et entrées LoreBase, modifier sélections, épingles, verrous et clés, et lire ou modifier Entity-Lore ; `eventBase.search()` lance une recherche comme une réponse. La page PublicAPI liste vos réponses aux autres extensions, avec **Suppress all warnings**.
- **LoreBase High Accuracy** : les entrées choisies sont envoyées entières dans le budget de lore, et le menu Accuracy règle lui-même Pick limit et Lore budget. L’étape de révision des passages a disparu.
- **Vectorize Content** : `/vf-sync` et `/vf-vectorize` lisent une plage nommée par IDs de message via Catch up et Read again.

---

## Ajouts propres à VectTauri

### Transport intégré

Aucun plugin Node Similharity, Node.js, Termux ou serveur supplémentaire n’est nécessaire. Les URLs `/api/plugins/similharity/*` sont servies dans le WebView :

- Standard/Vectra utilise `/api/vector/*` du moteur Rust de TauriTavern ;
- Qdrant utilise le REST direct ;
- toutes les autres requêtes passent par le `fetch` d’origine de l’hôte.

Le shim intégré est à parité avec **Similharity-Plugin-Dev `7927b32`** :

- **ordre des écritures par collection** (`builtin-write-order.js`) : les insertions s’enregistrent dès leur arrivée ; suppressions, modifications et purges marquent les insertions en cours comme dépassées, pour qu’une tentative lente ou doublée (*hedge*) ne fasse pas réapparaître un élément supprimé ;
- **sécurité des requêtes** (`builtin-safety.js`) : en-têtes vérifiés avant envoi, messages d’erreur serveur explicites, clés masquées dans tout texte d’erreur ;
- **embeddings depuis le WebView** (`builtin-embedding.js`) : OpenRouter, Custom/OpenAI-compatible (ex. NanoGPT) et vLLM, appelés directement, y compris sur un profil de connexion ;
- **décisions Jev** (`builtin-decisions.js`) : la route `/systemone` de LoreBase **Fast and Cheap [Jev]**, sur un profil OpenRouter ou Custom.

### Clés API dans le WebView

TauriTavern ne renvoie au WebView que des clés masquées, et refuse `/api/secrets/find` (erreur *« Keys exposure not allowed »*) tant que l’exposition des clés n’est pas autorisée. Or le shim intégré appelle lui-même les APIs d’embedding et Jev : il lui faut la clé en clair.

VectTauri garde donc sa propre copie des clés collées dans ses boîtes de clé, dans le store d’extension de TauriTavern (jamais dans les réglages). Ordre de recherche d’une clé (`builtin-credentials.js`) :

1. la copie locale de VectTauri ;
2. sinon `/api/secrets/find` sur l’hôte. Avec l’identifiant de clé d’un profil, l’hôte passe en premier, puisqu’un profil peut viser une autre clé que la copie locale.

Si l’hôte refuse une fois (403), VectTauri ne le redemande plus pendant la session : le toast « Backend error » n’apparaît qu’une fois, et un avertissement dans les logs indique quoi faire.

Les appels de chat (EventBase, Agent Mode, StoryArc, modèle LoreBase) ne sont pas concernés : ils passent par le Connection Manager, et c’est le backend de TauriTavern qui lit la clé du profil.

### Clé API Jev

Groupe **WorldInfo → LoreBase model → Accuracy « Fast and Cheap [Jev] » → Jev**, champ **Jev API key**, affiché sous TauriTavern uniquement.

- La clé est gardée seulement par VectTauri (pas dans les secrets de TauriTavern, pas dans les réglages) et envoyée seulement à Jev.
- Jev l’utilise en priorité, sans interroger l’hôte : plus de toast *« Keys exposure not allowed »* au Test connection.
- La poubelle la supprime, après confirmation.
- Sans clé ici, Jev essaie la copie locale du fournisseur, puis l’hôte. Sur un profil Custom sans clé, Jev est appelé sans en-tête `Authorization`.

### Reasoning effort

**Core → EventBase model → Reasoning effort** remplace l’ancien interrupteur *Turn off model thinking* :

- **None** (coupe le raisonnement), **Minimal**, **Low**, ou **Model default** (paramètre omis) ;
- pour les modèles qui refusent `none` et `minimal`, comme NanoGPT DeepSeek V4.1 Flash, choisir **Low** ou **Model default** ;
- tant que le menu n’a pas été changé, l’ancien réglage `should_disable_thinking` s’applique (`none` ou `minimal`) ;
- le choix s’applique aussi au modèle de liens StoryArc.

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
| **Core** | Backend vectoriel, embedding, modèle EventBase et son **Reasoning effort**. |
| **ChatHistory** | Top-K, importance minimale, seuil de similarité, format d’injection, Story State, Core Facts et Last retrieval. |
| **AutoSync** | Nombre de tours par run et relecture d’une plage de messages. |
| **AgentMode** | Planificateur optionnel, avec modèle dédié ou hérité d’EventBase. |
| **StoryArc** | Activer le mode, générer les liens, ouvrir LinkGraph et gérer les entités. |
| **WorldInfo → LoreBase** | Choisir les entrées, générer clés et vecteurs, tester les décisions. **High Accuracy** ou **Fast and Cheap [Jev]** (profil OpenRouter/Custom, champ **Jev API key** sous TauriTavern). |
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
- **LoreBase Fast and Cheap [Jev]** fonctionne sur un profil OpenRouter ou Custom. Sous TauriTavern, collez la clé dans **Jev API key** (voir plus haut) : la clé du profil reste cachée par l’hôte.
- **Embeddings OpenRouter / OpenAI-compatible (Custom, vLLM, ex. NanoGPT) avec Qdrant** fonctionnent après avoir collé la clé une fois dans la boîte correspondante (**Core → Embedding**, boîte OpenRouter ou vLLM). Il n’existe pas de boîte de clé « Custom » : la boîte vLLM écrit à la fois les emplacements `api_key_custom` et `api_key_vllm` de l’hôte. Seul `transformers` (et une clé OpenRouter absente) répond encore `501` sur `/get-embedding` et `/batch-embeddings`.
- Les clés enregistrées avant la prise en charge des copies locales doivent être recollées une fois dans VectTauri (l’hôte ne renvoie que leur version masquée).
- Aucun module Rust n’est fourni dans cette extension.
- Les tests GUI-DNA nécessitant un checkout `mvu-helper` sont ignorés quand ce dépôt voisin est absent.

---

## Vérification

```bash
npm test
```

Dernier résultat observé (28/11/2026) :

```text
270 fichiers de tests passés, 1 ignoré
4302 tests passés, 6 ignorés
```

Les tests `credential-safety` vérifient que seul `builtin-credentials.js` lit `/api/secrets/find`, que seuls les modules du shim (embeddings, Jev) envoient un en-tête `Authorization`, et qu’aucune clé n’est un réglage VectTauri.

Qdrant local a également été validé avec un cycle création → insertion → recherche → suppression sur une collection temporaire.

---

## Historique des modifications VectTauri

| Commit | Modification |
|---|---|
| `e449a2b` | Qdrant pris en charge par le transport REST intégré. |
| `2a17511` | Rebase sur VectFox alpha avec Similharity dans l’application. |
| `fef53ee` | Réglages Story State et Core Facts exposés. |
| `2b75f23`, `5c132c5`, `8572fec` | Documentation VectTauri, installation par l’URL Git. |
| `838823c` | Chargement depuis un point d’entrée `index.js` à la racine. |
| `1ad8efd` | Import des métadonnées de collection corrigé dans `core/eventbase-pins.js`. |
| `bd59ca3` | Portage depuis `vectfox/alpha` : Entity-Lore, Chunk Visualizer, ordre des écritures EventBase, groupe `eventBase` de l’API publique. |
| `b7d742c` | Parité du shim intégré avec Similharity-Plugin-Dev `7927b32` : ordre des écritures, sécurité des requêtes, Qdrant. |
| `e4718f9` | Clés OpenAI-compatible, OpenRouter et Jev dans le shim intégré, copie locale des clés. |
| `a18b11e` | Menu **Reasoning effort** (Low et Model default ajoutés). |
| `f15bf3f` | Jev utilise la copie locale de la clé avant de demander l’hôte. |
| `012851d` | Champ **Jev API key** sous TauriTavern, refus de l’hôte mémorisé pour la session, README complété. |
| *(ce commit)* | Portage depuis `vectfox/alpha` jusqu’à `68a6d663` (3.6.295) : slash commands, Search memory on each reply, écritures LoreBase et Entity-Lore de l’API publique, High Accuracy. |

---

## Crédits

- **KritBlade** — VectFox et Similharity, dont VectTauri reprend l’architecture et les fonctionnalités.
- **Coneja Chibi** — VectHare, projet initial.
- **Darkatse** — TauriTavern.
- **Lunarcade Digital / Samsli69** — adaptation VectTauri.

Voir le fichier [LICENSE](LICENSE) pour les conditions.
