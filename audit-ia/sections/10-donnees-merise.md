# 10. Données et modèle Merise

> **Avertissement de méthode.** Le MCD et le MLD ci-dessous sont une **reconstruction conceptuelle** du domaine de VectTauri. Le stockage réel n'est pas une base relationnelle : il combine des objets JSON dans `settings.json` (`extension_settings.vecttauri`), des champs de `chatMetadata`, des points Qdrant ou Vectra, des métadonnées de chunks dans le KV de TauriTavern, et les fichiers de lorebooks de l'hôte. Les cardinalités et les clés du MCD/MLD expriment donc des règles de lecture et de cohérence observées dans le code ; elles ne sont pas des contraintes SQL imposées par un SGBD. Les diagrammes se lisent avec les sources `.mmd` citées et les preuves `src/...:LIGNE`.

## 10.0 Index des diagrammes Merise

| Diagramme | Source `.mmd` | Rendu | Rôle |
|---|---|---|---|
| MCD 1/2 — mémoire, récit, profils | [`merise-mcd-memoire-et-recit.mmd`](../diagrams/merise-mcd-memoire-et-recit.mmd) | [SVG](../diagrams/merise-mcd-memoire-et-recit.svg) · [PNG](../diagrams/merise-mcd-memoire-et-recit.png) | Entités et associations de la mémoire événementielle |
| MCD 2/2 — LoreBase et lore vivant | [`merise-mcd-lorebase-et-lore-vivant.mmd`](../diagrams/merise-mcd-lorebase-et-lore-vivant.mmd) | [SVG](../diagrams/merise-mcd-lorebase-et-lore-vivant.svg) · [PNG](../diagrams/merise-mcd-lorebase-et-lore-vivant.png) | Entités et associations des lorebooks et de LoreBase |
| MLD 1/2 — tables mémoire | [`merise-mld-memoire.mmd`](../diagrams/merise-mld-memoire.mmd) | [SVG](../diagrams/merise-mld-memoire.svg) · [PNG](../diagrams/merise-mld-memoire.png) | Tables, clés et références de la partie mémoire |
| MLD 2/2 — tables LoreBase | [`merise-mld-lorebase.mmd`](../diagrams/merise-mld-lorebase.mmd) | [SVG](../diagrams/merise-mld-lorebase.svg) · [PNG](../diagrams/merise-mld-lorebase.png) | Tables, clés et références de la partie LoreBase |
| Vues dérivées | [`merise-vues-derivees.mmd`](../diagrams/merise-vues-derivees.mmd) | [SVG](../diagrams/merise-vues-derivees.svg) · [PNG](../diagrams/merise-vues-derivees.png) | Concepts reconstruits, non persistés |

Le MCD global est un seul modèle conceptuel, présenté en deux paquets pour rester lisible : les entités `Compte`, `Chat`, `Personnage`, `Collection` et `LivreLore` sont partagées. Le MLD suit le même découpage. Les vues dérivées ne sont pas des tables : elles montrent ce qui est recalculé à partir des payloads, des settings ou de la mémoire de session.

## 10.1 Où vivent réellement les données

| Donnée | Stockage réel | Clé / portée | Preuves |
|---|---|---|---|
| Réglages VectTauri | `extension_settings.vecttauri` dans `settings.json` | Objet global du profil SillyTavern | `src/sillytavern/settings.js:3-4` ; `src/index.js:139-196` |
| Registre des collections | `extension_settings.vecttauri.vecttauri_collection_registry` (tableau) | Clés de registre `backend:id` | `src/features/collections/collection-loader.js:100-106` |
| Records de collection | `extension_settings.vecttauri.collections[registryKey]` | Par clé de registre | `src/features/collections/collection-metadata.js:25-42`, `:101-162` |
| Progression d'extraction | `collections[registryKey].eventbaseProgress` (sous-objet JSON) | Par collection | `src/features/eventbase/eventbase-store.js:45-75`, `:115-145` |
| Épingles Core Facts | `collections[registryKey].pinnedEventHashes` | Par collection | `src/features/collections/eventbase-pins.js:1-12` |
| Fusions / masques d'entités StoryArc | `storyEntityMerges`, `storyEntityHiddenNames`, `storyEntityDismissedMerges` | Par collection | `src/features/collections/collection-metadata.js:35-41` |
| Record Entity-Lore | `collections[registryKey].entityLore` | Par collection | `src/features/entity-lore/entity-lore.js:331-333` ; `src/features/entity-lore/entity-lore-core.js:225-243` |
| Sélections LoreBase | `extension_settings.vecttauri.lorebase_books[bookName].selections` | Par livre, puis par sélection | `src/features/lorebase/lorebase-books.js:32-59` |
| Événements | Points Qdrant (payload) ou points Vectra | Collection EventBase ; hash de point | `src/features/eventbase/eventbase-store.js:489-600` ; `src/features/vector-backend/qdrant.js:1-27` |
| Liens narration | Champ `story_links` du payload de l'événement | Par point d'événement | `src/features/eventbase/story-arc-links.js:280-291` ; `src/features/eventbase/story-arc-links-core.js:1-13` |
| Clés LoreBase | Collection Qdrant sans vecteurs `vecttauri_lorebase_keys` | `(user, book, uid)` | `src/features/vector-backend/builtin-qdrant.js:29-30`, `:2058-2124` ; `src/features/lorebase/lorebase-keys.js:2-8` |
| Vecteurs LoreBase | Points Qdrant, un par partie d'entrée ; collection du compte ou collection partagée | `bookName` + tenant ; `uid` + `partNumber` | `src/features/lorebase/lorebase-vectors.js:1-16` ; `src/features/lorebase/lorebase-vectors-core.js:40-64`, `:78-110` |
| Lore vivant | `chatMetadata.vecttauri_living_lore` | Par chat, puis par `(book, uid)` | `src/shared/living-lore-core.js:35` ; `src/shared/living-lore.js:21-24` ; `src/features/living-lore/living-lore.js:476-482` |
| État narratif | `extension_settings.vecttauri.story_state_by_chat[chatUUID]` | Par UUID de chat | `src/features/vecttauri/story-state.js:18-25`, `:212-249` |
| Profils de mémoire | `extension_settings.vecttauri.eventbase_memory_profiles` (tableau) | Par clé `avatar:<avatar>` ou `book:<livre>` | `src/shared/memory-profiles.js:1-25` |
| Épingles LoreBase et livres ajoutés au chat | `chatMetadata.vectfox_lorebase_pins`, `vectfox_chat_lorebooks` | Par chat | `src/features/lorebase/lorebase-pins.js:12` ; `src/features/lorebase/lorebase-chat-books.js:37` |
| Envois récents LoreBase (carry over) | `chatMetadata.vectfox_lorebase_recent` | Par chat | `src/features/lorebase/lorebase-carry.js:15` |
| Étiquettes de bench | `chatMetadata.vectfox_lorebase_bench_labels` | Par chat | `src/features/lorebase/lorebase-bench-labels.js:10` |
| Livres, personnages, chats, lorebooks | Référentiels de l'hôte (fichiers SillyTavern) | Le livre par son nom, le personnage par son avatar, le chat par son fichier/UUID | `src/features/lorebase/lorebase-books.js:104-115` ; `src/shared/collection-ids.js:339-355` |
| Cache de métadonnées du transport intégré | `__TAURITAVERN__.api.extension.store` ou repli `extension_settings.vecttauri.builtinStores` | Namespace `chunkmeta::<collectionId>` | `src/features/vector-backend/builtin-store.js:1-25`, `:174-178` |
| Traces de récupération | Mémoire de session uniquement | Par chat, dernier tour | `src/shared/retrieval-trace.js:1-14` |
| Rapports d'appels LLM | Événement `vectfox_llm_call_finished` et écouteurs en session | Par appel | `src/features/llm-provider/llm-call-report.js:1-56` |

Précisions physiques utiles :

- Une collection EventBase est identifiée par une clé de registre `backend:id` ; la partie `backend` peut être `standard` ou `qdrant`. Le mode multi-collection de Qdrant utilise la collection partagée `vecttauri_main` et le champ `content_type` comme locataire ; sinon, chaque collection a sa propre collection Qdrant (`src/features/vector-backend/qdrant-target.js:14-21`, `:64-69`).
- LoreBase range les vecteurs d'un compte dans une collection `vf_lorebase_<compte>` (ou dans `vecttauri_main` si le mode partagé est actif) ; le livre y est un tenant `vf_lorebase_qdrant_<compte>_<nom>_<hash>` (`src/features/lorebase/lorebase-vectors-core.js:40-64`).
- Le backend Standard (Vectra) peut ne stocker que `{hash, text, index}` ; dans ce cas, les champs de contenu d'un événement sont récupérés en relisant le texte d'embedding, et non le payload (`src/features/eventbase/eventbase-schema.js:404-413`, `:416-439`). Le payload riche est fourni par le transport Similharity intégré ou le plugin.
- Les clés et vecteurs LoreBase passent par des routes Similharity (`/api/plugins/similharity/lorebase/keys/*`) servies, en TauriTavern, par le transport intégré (`src/features/lorebase/lorebase-routes.js:14-16`, `:31-40` ; `src/features/vector-backend/builtin-similharity.js:1248-1287`).
- Les exports ne sont pas une source de vérité : ils sont des copies portables. Le format `.vectfox.json` porte un en-tête `version`, `exportDate`, `generator` (`src/shared/export-file-header.js:8-15`) et un export de collection contient `embedding`, `collection`, `settings`, `chunks`, `stats` (`src/features/collections/collection-export.js:562-608`). Le PNG embarque le JSON dans un chunk `zTXt`/`tEXt` sous le mot-clé `VectFox` (`src/features/collections/png-export.js:34`, `:648-680`). Les liens StoryArc et les fichiers LoreBase ont leurs propres types de fichier (`src/features/eventbase/story-arc-links-core.js:547` ; `src/features/lorebase/lorebase-files-core.js:18-20`, `:317`).

## 10.2 MCD — modèle conceptuel de données

### 10.2.1 Conventions

- **Entité persistée** : bleu clair ; **référentiel hôte** : gris ; **concept dérivé** : vert pointillé ; **donnée embarquée** : orange ; **donnée transitoire** : violet pointillé.
- Le **premier attribut** de chaque entité est son identifiant conceptuel. Les noms de relations sont des verbes ; les cardinalités sont notées `(min,max)` côté entité.
- Les associations `Chat — Collection` et `Personnage — Collection` expriment les **verrous** (tableaux d'identifiants) ; les mentions d'un événement vers un personnage, un lieu, un objet ou un concept sont **dérivées** des listes JSON du payload. Ces associations n'impliquent pas de table de jointure.
- `Personnage` désigne la **fiche personnage de l'hôte** (identifiée par son avatar), utilisée pour les verrous, les profils de mémoire et les relations avec les chats. Les noms de personnages cités dans les événements sont des chaînes, pas des clés étrangères ; leur regroupement canonique est une vue dérivée.

### 10.2.2 MCD 1/2 — mémoire, récit et profils

![MCD 1/2 — mémoire, récit et profils](../diagrams/merise-mcd-memoire-et-recit.svg)

*Source : [`merise-mcd-memoire-et-recit.mmd`](../diagrams/merise-mcd-memoire-et-recit.mmd) — rendu : [PNG](../diagrams/merise-mcd-memoire-et-recit.png).*

**Entités.** `Compte` (handle du compte SillyTavern) ; `Persona` (handle de création) ; `Chat` (UUID et identifiant de fichier) ; `Personnage` (avatar, nom, livre propre) ; `Collection` (clé de registre, type, portée, état, auteur, épingles, fusions StoryArc) ; `Curseur d'extraction` (pointeur de lecture de la collection) ; `Événement` (payload du point) ; `Lien narratif` (lien embarqué dans `story_links`) ; `État narratif` (note de situation par chat) ; `Profil de connexion` (référentiel hôte) ; `Appel LLM` (transitoire) ; et les concepts dérivés `Fil narratif`, `Lieu`, `Objet`, `Concept`.

**Associations et cardinalités à retenir.**

| Association | Cardinalités | Lecture |
|---|---|---|
| Compte — Persona | `1,1` — `0,n` | Un compte a zéro ou plusieurs personas ; une persona appartient à un compte. |
| Persona — Collection | `1,1` — `0,n` | Une collection est créée par une persona ; une persona peut en créer plusieurs. |
| Chat — Collection | `0,n` — `0,n` | Verrous de chat : une collection peut être liée à plusieurs chats et inversement (`lockedToChatIds`). |
| Personnage — Collection | `0,n` — `0,n` | Verrous de personnage (`lockedToCharacterIds`). |
| Chat — Personnage | `0,n` — `0,n` | Personnages d'un chat (chat solo ou groupe). |
| Chat — État narratif | `1,1` — `0,1` | Un état narratif appartient à un chat ; un chat en a au plus un. |
| Collection — Curseur d'extraction | `1,1` — `0,1` | Le curseur est un record de collection ; il peut être vide avant la première lecture. |
| Collection — Événement | `1,1` — `0,n` | Un événement appartient à une seule collection ; une collection contient zéro ou plusieurs événements. |
| Événement — Lien narratif | `1,1` — `0,n` (source) et `1,1` — `0,n` (cible) | Un lien source un événement plus récent vers un événement plus ancien. |
| Lien narratif — Fil narratif | `0,n` — `0,1` | Un lien peut nommer un fil (`thread`) ; un fil regroupe zéro ou plusieurs liens. Le fil est dérivé. |
| Événement — Personnage / Lieu / Objet / Concept | `0,n` — `0,n` | Mentions issues de `characters`, `informed_characters`, `locations`, `items`, `concepts` ; associations conceptuelles dérivées. |
| Appel LLM — Profil de connexion | `0,n` — `0,1` | Un appel peut utiliser un profil ; un profil peut être utilisé par plusieurs appels. L'appel n'est pas persisté. |

Le curseur d'extraction porte les fenêtres et le pointeur, dont la forme est documentée dans `eventbase-store.js:45-75` et le type de `readEventBaseProgress` (`src/features/eventbase/eventbase-store.js:115-125`). Les épingles Core Facts sont des hashes d'événements stockés dans le record de collection, pas dans le payload (`src/features/collections/eventbase-pins.js:1-12`). Les fusions d'entités sont des listes dans ce même record (`src/features/collections/collection-metadata.js:35-41`).

### 10.2.3 MCD 2/2 — LoreBase et lore vivant

![MCD 2/2 — LoreBase et lore vivant](../diagrams/merise-mcd-lorebase-et-lore-vivant.svg)

*Source : [`merise-mcd-lorebase-et-lore-vivant.mmd`](../diagrams/merise-mcd-lorebase-et-lore-vivant.mmd) — rendu : [PNG](../diagrams/merise-mcd-lorebase-et-lore-vivant.png).*

**Entités.** `Compte`, `Chat`, `Personnage`, `Livre de lore`, `Entrée de lorebook`, `Sélection LoreBase`, `Profil de mémoire`, `Clé LoreBase`, `Partie vectorielle LoreBase`, `Lore vivant`, `Version du lore vivant`, `Suivi Entity-Lore` et `Collection`.

**Associations et cardinalités à retenir.**

| Association | Cardinalités | Lecture |
|---|---|---|
| Compte — Clé/Partie vectorielle LoreBase | `1,1` — `0,n` | Les clés et vecteurs LoreBase sont rangés par compte (tenant Qdrant). |
| Livre — Entrée de lorebook | `1,1` — `0,n` | Une entrée appartient à un livre ; le couple `(bookName, uid)` est l'identifiant. |
| Livre — Sélection LoreBase | `1,1` — `0,n` | Un livre porte une ou plusieurs sélections (`lorebase_books[bookName].selections`). |
| Sélection — Entrée | `0,n` — `0,n` | Les entrées sélectionnées sont stockées en plages d'uid (`selectedEntries`). |
| Sélection — Chat / Personnage | `0,n` — `0,n` | Verrous de la sélection ; une sélection peut être verrouillée à un chat ou à un personnage. |
| Livre — Entrée — Clé/Partie vectorielle | `1,1` — `0,1` et `1,1` — `0,n` | Une entrée a au plus une clé et zéro ou plusieurs parties vectorielles ; une partie n'existe que pour une entrée sélectionnée. |
| Chat / Entrée — Lore vivant | `1,1` — `0,n` | Un record de lore vivant est unique par `(chat, livre, uid)`. |
| Lore vivant — Version | `1,1` — `0,n` | Un record empile des versions (et une proposition). |
| Collection — Suivi Entity-Lore | `1,1` — `0,1` | Le record `entityLore` appartient à une collection ; il désigne le livre qu'Entity-Lore écrit. |
| Livre — Suivi Entity-Lore | `0,1` — `0,n` | Le livre suivi peut ne pas exister encore ; il est créé par Entity-Lore. |
| Personnage / Livre — Profil de mémoire | `0,1` — `0,n` | Un profil cible soit un personnage (`avatar:...`), soit un livre (`book:...`), de façon exclusive. |

Les sélections et leurs verrous sont des tableaux JSON dans les settings (`src/features/lorebase/lorebase-selections-core.js:32-38` ; `src/features/lorebase/lorebase-books.js:32-59`). Les clés et vecteurs sont, eux, dans Qdrant (`src/features/lorebase/lorebase-keys.js:2-8` ; `src/features/lorebase/lorebase-vectors.js:1-16`). Le lore vivant n'écrit jamais le lorebook : ses versions sont dans le record du chat (`src/shared/living-lore.js:1-13` ; `src/features/living-lore/living-lore.js:1-8`).

### 10.2.4 Concepts dérivés — ce qui n'est pas une table

![Vues dérivées — concepts reconstruits](../diagrams/merise-vues-derivees.svg)

*Source : [`merise-vues-derivees.mmd`](../diagrams/merise-vues-derivees.mmd) — rendu : [PNG](../diagrams/merise-vues-derivees.png).*

- `V_PersonnageCité`, `V_Lieu`, `V_Objet`, `V_Concept` sont reconstruits à partir des listes du payload d'événement (`characters`, `informed_characters`, `locations`, `items`, `concepts`, `keywords`) (`src/features/eventbase/eventbase-schema.js:341-367`). Les noms ne sont pas normalisés et peuvent être fusionnés par `storyEntityMerges` (`src/features/collections/collection-metadata.js:35-41`).
- `V_FilNarratif` est reconstruit depuis les liens `story_links` (type, `thread`, `event_id` de la cible) et l'ordre des événements (`src/features/eventbase/story-arc-links-core.js:1-13`, `:440-465`). Aucune table de fils n'existe.
- `V_AppelLLM` et `V_Recherche` sont des vues de session, pas des données persistées : la trace de récupération est explicitement en mémoire (`src/shared/retrieval-trace.js:1-14`) et les rapports d'appels LLM sont émis à chaud (`src/features/llm-provider/llm-call-report.js:1-56`).
- Entity-Lore et Living Lore produisent des données **persistées mais dérivées** : leur cycle de vie dépend d'un run, d'un modèle et de preuves (événements cités) ; elles ne remplacent jamais les événements canoniques.

## 10.3 MLD — modèle logique de données

### 10.3.1 MLD 1/2 — tables mémoire

![MLD 1/2 — tables mémoire](../diagrams/merise-mld-memoire.svg)

*Source : [`merise-mld-memoire.mmd`](../diagrams/merise-mld-memoire.mmd) — rendu : [PNG](../diagrams/merise-mld-memoire.png).*

Clés et références principales :

- `COMPTE(handle)` ; `PERSONA(handle)` avec `compte_handle`→`COMPTE` ; `COLLECTION(registry_key)` avec `creator_handle`→`PERSONA` ; `CHAT(chat_uuid)` ; `PERSONNAGE(avatar)`.
- `CURSEUR_EXTRACTION(registry_key)` est en 1:1 avec `COLLECTION` ; `EVENEMENT(event_id)` porte `point_hash` (clé alternative du point) et `registry_key`→`COLLECTION`.
- `LIEN_NARRATIF(event_source_id, event_cible_id)` : clé composite, deux références vers `EVENEMENT` ; c'est la projection du champ JSON `story_links`.
- `ETAT_NARRATIF(chat_uuid)` en 1:1 avec `CHAT` ; le contenu de `rebuild_draft` et des ancres reste JSON.
- Les relations pointillées `CHAT — COLLECTION`, `PERSONNAGE — COLLECTION` et `CHAT — PERSONNAGE` correspondent à des listes JSON ou à l'hôte ; elles ne sont pas matérialisées par des clés étrangères en base.

Le MLD conserve volontairement les listes JSON : `extracted_windows`, `unfinished_windows`, `keywords`, `characters`, `informed_characters`, `locations`, `items`, `concepts`, `open_threads`, `resolved_threads`. Les éclater en tables de jointure serait une normalisation supplémentaire, pas une fidélité au stockage. Les identifiants des chats et collections sont réellement natifs : l'UUID du chat vient de `chat_metadata.integrity` (repli sur l'identifiant de fichier) (`src/shared/collection-ids.js:339-355`) ; la collection est identifiée par `backend:id` (`src/shared/collection-ids.js:449-457`).

### 10.3.2 MLD 2/2 — tables LoreBase et lore vivant

![MLD 2/2 — tables LoreBase et lore vivant](../diagrams/merise-mld-lorebase.svg)

*Source : [`merise-mld-lorebase.mmd`](../diagrams/merise-mld-lorebase.mmd) — rendu : [PNG](../diagrams/merise-mld-lorebase.png).*

Clés et références principales :

- `LIVRE_LORE(nom)` ; `ENTREE_LOREBOOK(book_name, uid)` avec `book_name`→`LIVRE_LORE`.
- `SELECTION_LORE(book_name, selection_id)` ; les entrées sélectionnées et les verrous restent des tableaux JSON (`selected_entries`, `locked_to_chat_ids`, `locked_to_character_avatars`). Les relations pointillées vers `ENTREE_LOREBOOK`, `CHAT` et `PERSONNAGE` expriment les associations conceptuelles du MCD.
- `LOREBASE_CLE(user_handle, book_name, uid)` : clé composite ; champs `keys`, `title`, `description`, `written_at`. Le stockage physique est une collection Qdrant sans vecteurs (`src/features/vector-backend/builtin-qdrant.js:2058-2124` ; `src/features/lorebase/lorebase-keys.js:2-8`, `:78`).
- `LOREBASE_PARTIE(point_id)` : clé du point, `point_hash`, `user_handle`→`COMPTE`, `(book_name, uid)`→`ENTREE_LOREBOOK`, `part_number`, `text`, `embedding_source`, `embedding_model`. Une partie est un passage d'entrée ; le hash dérive de l'uid et du texte, et l'identifiant du point est un UUID dérivé du livre et du hash (`src/features/lorebase/lorebase-vectors-core.js:57-93`). Le modèle d'embedding est estampillé à l'insertion par le transport (`src/features/lorebase/lorebase-vectors-core.js:96-110` ; `src/features/vector-backend/builtin-similharity.js:593-604`).
- `LORE_VIVANT(chat_uuid, book_name, uid)` ; `VERSION_LORE_VIVANT(chat_uuid, book_name, uid, version_index)` avec références vers `LORE_VIVANT` et `ENTREE_LOREBOOK`. Le record du chat et ses versions sont imbriqués dans `chatMetadata.vecttauri_living_lore` (`src/shared/living-lore.js:21-24` ; `src/shared/living-lore-core.js:35`, `:49-75`).
- `SUIVI_ENTITY_LORE(registry_key)` en 1:1 avec `COLLECTION` ; `book_name`→`LIVRE_LORE` (optionnel) ; les états par nom restent JSON (`src/features/entity-lore/entity-lore.js:331-333` ; `src/features/entity-lore/entity-lore-core.js:225-243`).
- `PROFIL_MEMOIRE(profile_key)` ; `avatar`→`PERSONNAGE` ou `book_name`→`LIVRE_LORE` de façon exclusive ; les préférences de récupération sont des champs (liste dans `src/shared/memory-profiles.js:1-25`).

Le MLD omet volontairement les tables suivantes, qui sont des champs secondaires de `chatMetadata` : `lorebase_pin`, `chat_lorebook`, `lorebase_envoi`, `lorebase_bench_labels`. Elles sont inventoriées dans le dictionnaire ci-dessous. De même, `APPEL_LLM` n'a pas de table : il n'est pas persisté (`src/features/llm-provider/llm-call-report.js:1-56`).

## 10.4 Dictionnaire des données

Les types sont indiqués tels qu'ils se lisent dans le code : `string`, `number`, `bool`, `json`, `string[]`. Les citations renvoient aux constructeurs, validateurs ou lecteurs.

### 10.4.1 Événement, fenêtres et liens

| Attribut | Type | Persisté dans | Description / preuve |
|---|---|---|---|
| `event_id` | string | payload du point | `eb_<timestamp>_<windowStart>_<sourceIndex>_<suffixe>` (`src/features/eventbase/eventbase-extractor.js:774`) |
| `event_type` | string | payload | Vocabulaire contrôlé de 18 valeurs, `other` en repli (`src/features/eventbase/eventbase-schema.js:27-46`, `:282-287`) |
| `importance` | number 1..10 | payload | Borne et arrondi dans `validateEvent` (`eventbase-schema.js:289-300`) |
| `summary` | string | payload | Obligatoire ; un événement sans résumé est rejeté (`eventbase-schema.js:302-306`) |
| `DateTime` | ISO string | payload | Date ISO réelle ou `null` ; `source_datetime` conserve le jour calendaire d'origine (`eventbase-schema.js:166-225`, `:339-348`) |
| `scene_time` | string ≤ 100 | payload | Date/heure verbatim de l'histoire (`eventbase-schema.js:352-354`) |
| `cause`, `result` | string | payload | Contexte et résultat (`eventbase-schema.js:355-356`) |
| `characters`, `informed_characters` | string[] | payload | Personnages présents / informés (`eventbase-schema.js:308-316`) |
| `locations`, `items`, `concepts` | string[] | payload | Listes dérivées ; `concepts` est fusionné dans `keywords` (`eventbase-schema.js:309-331`) |
| `keywords` | string[] | payload | Mots-clés, concepts inclus (`eventbase-schema.js:317-331`) |
| `open_threads`, `resolved_threads` | string[] | payload | Fils ouverts / résolus (`eventbase-schema.js:333-337`) |
| `state_basis` | `observed` \| `belief` \| `report` | payload | Base d'une affirmation (`eventbase-schema.js:343`) |
| `sub_tags` | JSON | payload | Marques `title`/`faction` reconnues (`eventbase-schema.js:68-71`, `:228-263`) |
| `evolution` | JSON | payload | Point de bascule d'un personnage (`src/shared/character-evolution.js:13-27`) |
| `sensory_detail`, `habit` | string ≤ 160 | payload | Détails observés, jamais sur une croyance ou un rapport (`src/features/eventbase/memory-tiers.js:42-52`) |
| `should_persist` | bool | payload | Marque un fait permanent (`eventbase-schema.js:366`) |
| `source_message_ids`, `source_message_hashes` | number[] / string[] | payload | Messages source d'une fenêtre (`src/features/eventbase/eventbase-extractor.js:775-776`) |
| `source_window_start`, `source_window_end` | number | payload | Bornes de la fenêtre (`eventbase-extractor.js:777-778`) |
| `window_event_order`, `timeline_sort_key` | number | payload | Ordre et tri global (`eventbase-extractor.js:779-780` ; `eventbase-schema.js:87-100`) |
| `created_at`, `edited_at` | number | payload | Horodatage de stockage ; `edited_at` posé à l'édition (`eventbase-extractor.js:781` ; `src/features/eventbase/eventbase-event-edits.js:75`) |
| `real_world_date` | ISO string | payload | `send_date` du message, repli de date (`eventbase-extractor.js:782`) |
| `schema_version` | string | payload | Version du schéma d'événement ; 1.7 courante (`eventbase-schema.js:48-60`) |
| `updates` | event_id | payload | Événement modifié, en extraction memory-aware (`eventbase-schema.js:58-60` ; `eventbase-memory-neighbors-core.js:136-174`) |
| `story_links` | JSON | payload | Liens `{event_id, type, thread}` ; types `continues`, `caused_by`, `reveals` (`src/features/eventbase/story-arc-links-core.js:23-33`, `:440-465`) |

Le texte d'embedding est construit de façon déterministe depuis ces champs par `buildEmbedText` (`src/features/eventbase/eventbase-schema.js:385-399`) ; `parseEmbedText` ne récupère qu'un sous-ensemble et perd `importance`, `message_order`, `event_id`, `should_persist` (`eventbase-schema.js:404-439`). C'est la raison pour laquelle le backend Standard sans métadonnées riches est plus pauvre que Qdrant.

### 10.4.2 Collection, curseur, état narratif et profils

| Attribut | Type | Persisté dans | Description / preuve |
|---|---|---|---|
| `registryKey` | string `backend:id` | settings, clé de `collections` | Identité logique d'une collection (`src/features/collections/collection-metadata.js:25-42`, `:118-133`) |
| `enabled`, `autoSync`, `scope` | bool / `chat`\|`character` | settings | Activation, auto-sync, portée (`collection-metadata.js:72-105`, `:191-268`) |
| `lockedToChatIds`, `lockedToCharacterIds` | string[] | settings | Verrous de chat et de personnage (`collection-metadata.js:411-442`, `:551-571`) |
| `creatorHandle` | string | settings | Handle de la persona créatrice (`src/features/collections/collection-loader.js:157-180`) |
| `pinnedEventHashes` | number[] | settings | Épingles Core Facts, par hash (`src/features/collections/eventbase-pins.js:1-12`) |
| `eventbaseProgress` | JSON | settings | `vectorizationTip`, `extractedWindows`, `unfinishedWindows`, `windowSize`, `autoSyncStartMarker`, `isTrimmed`, `hasNoEventsYet`, `emptiedByUser`, `deletedTailRefusal`, `autoLinkRetry` (`src/features/eventbase/eventbase-store.js:45-75`) |
| `storyEntityMerges`, `storyEntityHiddenNames`, `storyEntityDismissedMerges` | JSON | settings | Fusions, masques et refus de fusion StoryArc (`collection-metadata.js:35-41`) |
| `entityLore` | JSON | settings | `bookName`, `entries`, `lockedNames`, `keptApart` (`src/features/entity-lore/entity-lore-core.js:225-243` ; `src/features/entity-lore/entity-lore.js:331-333`) |
| `story_state_by_chat[chatUUID]` | JSON | settings | `text`, `prev`, `anchor`, `prevAnchor`, `coveredIdx`, `pendingWindows`, `attempts`, `nextRetryAt`, `rebuildDraft`, `updatedAt` (`src/features/vecttauri/story-state.js:187-249`) |
| `eventbase_memory_profiles` | JSON[] | settings | Profil par `avatar:<avatar>` ou `book:<livre>` ; champs de récupération seulement (`src/shared/memory-profiles.js:1-25`) |

### 10.4.3 LoreBase, lore vivant et chat

| Attribut | Type | Persisté dans | Description / preuve |
|---|---|---|---|
| `selections[].id`, `name` | string | settings `lorebase_books[book].selections` | Identifiant et nom d'une sélection (`src/features/lorebase/lorebase-selections-core.js:32-38`) |
| `selections[].selectedEntries` | string[] (uid runs) | settings | Entrées sélectionnées, encodées en plages d'uid (`lorebase-selections-core.js:35`, `:57`) |
| `selections[].lockedToChatIds`, `lockedToCharacterAvatars` | string[] | settings | Verrous de la sélection (`lorebase-selections-core.js:37-38`) |
| `seenEntries` | string[] | settings | Entrées vues à l'ouverture de l'écran de sélection (`src/features/lorebase/lorebase-books.js:1-12`, `:58-59`) |
| `keys`, `title`, `description`, `written_at` | JSON / string | Qdrant `vecttauri_lorebase_keys` | Enregistrement d'une entrée, par `(user, book, uid)` (`src/features/lorebase/lorebase-keys.js:2-8`, `:78` ; `builtin-qdrant.js:2097-2121`) |
| `lorebookName`, `entryUid`, `partNumber`, `embeddingSource`, `embeddingModel` | string / int | Qdrant, point LoreBase | Métadonnées d'une partie vectorielle ; l'embedding est estampillé par le transport (`src/features/lorebase/lorebase-vectors.js:310-320` ; `lorebase-vectors-core.js:96-110` ; `builtin-similharity.js:593-604`) |
| `versions`, `reads`, `proposal`, `isLocked`, `isTrimmed`, `retryAtCount`, `failedAt` | JSON / bool / int | `chatMetadata.vecttauri_living_lore` | Record par `(book, uid)` ; versions plafonnées à 6, lectures à 20 (`src/shared/living-lore-core.js:49-75` ; `src/features/living-lore/living-lore-core.js:25-26`, `:379`) |
| `anchor`, `readTo`, `changes`, `basedOn`, `evidence` | JSON / string | chatMetadata | Une version repose sur une ancre de dernier message et des preuves d'événements (`src/shared/living-lore-core.js:20-28` ; `src/features/living-lore/living-lore.js:476-482`) |
| `lorebase_pins` | `{bookName, uid}[]` | `chatMetadata.vectfox_lorebase_pins` | Entrées épinglées au chat (`src/features/lorebase/lorebase-pins.js:12-59`) |
| `lorebase_recent` | JSON | `chatMetadata.vectfox_lorebase_recent` | Envois des dernières réponses pour le carry over (`src/features/lorebase/lorebase-carry.js:15-56`) |
| `vectfox_chat_lorebooks` | string[] | `chatMetadata` | Livres ajoutés au chat via LoreBase (`src/features/lorebase/lorebase-chat-books.js:37-57`) |
| `vectfox_lorebase_bench_labels` | JSON | `chatMetadata` | Étiquettes de bench conservées avec le chat (`src/features/lorebase/lorebase-bench-labels.js:10-23`) |

### 10.4.4 Appels, traces et référentiels de l'hôte

| Donnée | Attributs | Persistance | Preuve |
|---|---|---|---|
| Appel LLM | `feature`, `connection`, `provider`, `model`, `durationMs`, `outcome`, `usage`, `costUsd`, `finishReason`, `cutReason` | Non persisté ; émis à la fin de l'appel | `src/features/llm-provider/llm-call-report.js:14-56` |
| Trace de récupération | requête, candidats, scores, statut d'injection, budget | En mémoire, dernier tour par chat | `src/shared/retrieval-trace.js:1-14`, `:284-320` |
| Profil de connexion | `id`, `nom`, `source`, `modèle` | Référentiel hôte SillyTavern | Utilisé par `resolveLlmConnection` (`src/features/llm-provider/llm-provider-call.js:649-700`) |
| Personnage | `avatar`, `nom`, `livrePropre`, `livresAdditionnels`, description | Fichier personnage de l'hôte | `src/features/lorebase/lorebase-chat-books.js:56-79` ; `src/features/lorebase/lorebase-books.js:104-115` |
| Entrée de lorebook | `uid`, `comment`/titre, `content`, `key`, `disable`, `order`, etc. | Fichier lorebook de l'hôte | `src/features/lorebase/lorebase-entry-editor.js:46-70` ; `src/features/lorebase/lorebase-delivery-core.js:1-16` |

## 10.5 Règles de gestion

| Règle | Énoncé | Preuve |
|---|---|---|
| RG1 — interrupteur maître | Si `enabled === false`, VectFox ne fait pas son travail automatique (récupération, injection, auto-sync, picks). | `src/shared/feature-gate.js:30-32` ; `src/index.js:139-143` ; `src/features/eventbase/eventbase-reply.js:195-198` |
| RG2 — identité d'une collection | Une collection est identifiée par une clé de registre `backend:id` ; son type/scope se déduisent de l'ID et des métadonnées. | `src/features/collections/collection-metadata.js:72-105` ; `src/features/collections/collection-loader.js:100-106` |
| RG3 — collection en usage | Les lecteurs et l'auto-sync ne lisent que la collection en usage, résolue par les verrous de chat et, à défaut, de personnage ; une collection archivée n'est pas la collection en usage. | `src/features/eventbase/eventbase-chat-collections.js:131-160` ; `src/features/eventbase/eventbase-workflow.js:350-370` |
| RG4 — validation d'un événement | Un événement valide a un `event_type` du vocabulaire, une importance entière 1..10 et un résumé non vide ; les champs invalides sont corrigés ou supprimés avec trace. | `src/features/eventbase/eventbase-schema.js:274-373` |
| RG5 — durabilité avant marquage | Une fenêtre n'est marquée extraite qu'après insertion réussie ; un échec la laisse à rejouer. | `src/features/eventbase/eventbase-workflow.js:1082-1101` |
| RG6 — unicité du point | Le hash de point est dérivé de `event_id` sur 53 bits ; une collision dans un lot est refusée. | `src/features/eventbase/eventbase-store.js:489-600`, `:1884-1903` |
| RG7 — liens narratifs | Un lien référence un événement antérieur et porte un type (`continues`, `caused_by`, `reveals`) et un fil optionnel ; `story_links` est un champ du payload. | `src/features/eventbase/story-arc-links-core.js:23-33`, `:440-465` ; `src/features/eventbase/story-arc-links.js:280-291` |
| RG8 — état narratif unique par chat | `story_state_by_chat` contient au plus un record par UUID de chat ; une note invalide ou un chat changé la vide / la protège. | `src/features/vecttauri/story-state.js:18-25`, `:204-306` |
| RG9 — profil de mémoire ciblé | Un profil cible exclusivement un personnage ou un livre et ne remplace que des champs de récupération. | `src/shared/memory-profiles.js:1-25` |
| RG10 — sélections LoreBase | Les sélections appartiennent à un livre ; une sélection en usage est verrouillée au chat, sinon au personnage ; les entrées sont des uid runs. | `src/features/lorebase/lorebase-books.js:58-90` ; `src/features/lorebase/lorebase-selections-core.js:32-38`, `:67-75` |
| RG11 — disponibilité d'une entrée | Une entrée n'est prête que si ses clés et tous ses vecteurs du modèle d'embedding courant sont présents. | `src/features/lorebase/lorebase-readiness.js:1-20` |
| RG12 — clés LoreBase dans Qdrant | Les clés d'une entrée sont un point sans vecteur de `vecttauri_lorebase_keys`, par compte, livre et uid ; elles ne vivent pas dans le lorebook. | `src/features/lorebase/lorebase-keys.js:2-8` ; `src/features/vector-backend/builtin-qdrant.js:29-30`, `:2058-2124` |
| RG13 — parties vectorielles | Chaque passage d'une entrée sélectionnée est un point Qdrant, avec hash dérivé de l'uid et du texte ; une entrée non sélectionnée perd ses points. | `src/features/lorebase/lorebase-vectors-core.js:57-93`, `:150-175` ; `src/features/lorebase/lorebase-vectors.js:1-16` |
| RG14 — lore vivant | Une entrée suivie a des versions par chat ; le lorebook n'est jamais modifié ; la version courante n'est envoyée que si son ancre et ses preuves tiennent ; propositions et verrous sont respectés. | `src/shared/living-lore.js:1-13`, `:30-56` ; `src/shared/living-lore-core.js:20-35` ; `src/features/living-lore/living-lore.js:451-552` |
| RG15 — record Entity-Lore | Le record `entityLore` appartient à une collection ; il suit le livre écrit, les états des noms, les noms verrouillés et les noms tenus à l'écart. | `src/features/entity-lore/entity-lore.js:331-333` ; `src/features/entity-lore/entity-lore-core.js:225-243` |
| RG16 — exports versionnés | Tout fichier d'export commence par un en-tête `version`, `exportDate`, `generator` ; l'import lit la version majeure 1. | `src/shared/export-file-header.js:8-15` ; `src/features/collections/collection-export.js:705-735` |
| RG17 — secrets hors settings | Les clés d'API (Qdrant, OpenRouter, vLLM, embeddings) ne sont pas stockées dans `extension_settings.vecttauri` ; elles restent dans les slots de secrets de SillyTavern, et les copies héritées sont migrées au démarrage. | `src/index.js:159-196` ; `src/index.js:863-882` |
| RG18 — propriété des espaces Qdrant | En mode partagé, chaque point porte le locataire `content_type` ; LoreBase utilise en plus un tenant de livre par compte. | `src/features/vector-backend/qdrant-target.js:14-21`, `:64-69` ; `src/features/lorebase/lorebase-vectors-core.js:40-64` |
| RG19 — chat metadata solidaire du chat | Les champs écrits dans `chatMetadata` (lore vivant, pins, livres ajoutés, envois) sont sauvés avec le chat via `saveMetadata` ; une branche recopie les métadonnées. | `src/sillytavern/chat.js:9-22` ; `src/shared/living-lore.js:21-24` |

## 10.6 Limites de la reconstitution

1. **Pas de schéma relationnel imposé.** Il n'existe aucune table SQL ni contrainte d'intégrité référentielle en base : les clés et les cardinalités du MLD sont des conventions de lecture. Les seules validations réelles sont dans le code (par exemple `validateEvent`, `isEntryReady`, les conversions JSON).
2. **JSON plutôt que jointures.** Les listes de verrous, d'entrées sélectionnées, de mentions d'événements, de mots-clés, d'épingles et de fusions restent des tableaux JSON. Le MLD ne les éclate pas ; une normalisation 3NF ajouterait des tables de jointure et des clés étrangères, au prix d'un éloignement du stockage réel.
3. **Identités hétérogènes.** `event_id` est une chaîne propre à EventBase ; le point Qdrant est un hash dérivé ; le chat est identifié par l'UUID de `integrity` ou, à défaut, par l'identifiant de fichier ; la collection par `backend:id`. Les concepts `Lieu`, `Objet`, `Concept`, `Fil narratif` n'ont pas d'identifiant stable : ce sont des chaînes ou des libellés, éventuellement fusionnés par StoryArc.
4. **`Personnage` n'est pas une clé étrangère des mentions.** La fiche personnage (avatar) sert aux verrous et aux profils. Les mentions dans les événements sont des noms en texte ; `V_PersonnageCité` est une vue, pas une entité reliée par FK.
5. **Dérivés et données de session.** Entity-Lore, Living Lore et Story State sont persistés mais dépendants d'exécutions et de preuves ; les rapports d'appels LLM et les traces de récupération sont éphémères. Le diagramme des vues dérivées existe précisément pour éviter de les confondre avec des tables canoniques.
6. **Stockage vectoriel multiple.** Qdrant, Vectra et le transport intégré n'ont pas le même payload. Sur Vectra sans métadonnées riches, les champs de contenu d'un événement sont parses depuis le texte d'embedding (`src/features/eventbase/eventbase-schema.js:404-439`). Le MCD décrit le modèle conceptuel le plus riche ; le MLD n'est pas une projection uniforme de tous les backends.
7. **Historique de format.** `EVENTBASE_SCHEMA_VERSION` vaut 1.7 et le commentaire du schéma documente les ajouts 1.4, 1.5, 1.6 et 1.7 (`src/features/eventbase/eventbase-schema.js:48-60`). Les événements stockés avant une version peuvent manquer de champs ; l'import filtre les métadonnées par forme (`src/features/collections/collection-import-core.js:244-300`). Le MCD montre le modèle courant, pas toutes les variantes historiques.
8. **Frontière Qdrant et TauriTavern.** En TauriTavern, le contrat HTTP Similharity est servi dans la WebView et les métadonnées du transport peuvent être dans le KV d'extension ; avec le plugin Node sur SillyTavern, la frontière change. Le MLD est indépendant de cette implémentation, mais les preuves de stockage doivent être lues avec la section 03.
9. **Pas de transaction distribuée.** Les écritures multi-magasins (settings + Qdrant + chat + lorebooks) sont coordonnées par du code JavaScript, des files de tours et des sauvegardes ; ce n'est ni une transaction ACID ni une isolation de SGBD. Le MCD ne représente donc pas de contraintes de concurrence.
10. **Modèle volontairement limité aux données structurantes.** Les champs purement techniques, caches et sous-objets de `chatMetadata` (envois récents, étiquettes de bench, journaux, compteurs de reprise) ne sont pas tous dessinés ; ils figurent dans le tableau de stockage et le dictionnaire. Le MCD/MLD n'est pas un schéma exhaustif de chaque champ du dépôt.

## 10.7 Vérification

Les diagrammes Merise sont dans `audit-ia/diagrams/` et partagent la validation Mermaid 11.12.2 décrite dans la section 03 et dans [`audit-ia/diagrams/README.md`](../diagrams/README.md). Les sources `.mmd` sont la référence ; les SVG et PNG sont des rendus. Les preuves de code sont citées au fil du texte ; les deux sections se lisent ensemble : la section 03 explique le flux et les composants, la présente section explique ce qui est stocké, dérivé ou seulement transitoire.
