# 5. Extraction et synchronisation EventBase

> **Périmètre de cette section.** La chaîne d'**écriture** d'EventBase : déclencheurs, fenêtrage, construction du prompt, appel LLM, validation et normalisation, embeddings, insertion, mémoire consciente, remplacement/supersession, reprise et profils. La **récupération** des événements, l'injection, le re-rank, le ghosting et Agent Mode sont traités en section 6 ; StoryArc, Story State, Entity-Lore et Living Lore ne sont évoqués ici que comme **consommateurs** de la fin d'un run d'extraction.
>
> **Statuts employés** (voir section 1.5) : **Confirmé** (lisible dans le code, éventuellement couvert par un test ciblé), **À nuancer** (le code confirme une partie de l'affirmation), **Écart** (la documentation promet plus ou autre chose que ce que fait le code), **Non vérifié** (exigerait un fournisseur, un backend ou une mesure réelle).
>
> Commit audité : `301c129e`. Les numéros de ligne sont ceux de ce checkout.

## Sommaire

- [5.1 Résumé et concepts d'IA](#51-résumé-et-concepts-dia)
- [5.2 Vue d'ensemble et déclencheurs](#52-vue-densemble-et-déclencheurs)
- [5.3 Ordre d'exécution](#53-ordre-dexécution)
- [5.4 Schéma, prompt, sortie et validation](#54-schéma-prompt-sortie-et-validation)
- [5.5 Fonctionnalités détaillées](#55-fonctionnalités-détaillées)
- [5.6 Réglages et valeurs par défaut](#56-réglages-et-valeurs-par-défaut)
- [5.7 Limites, écarts avec le README et points non vérifiés](#57-limites-écarts-avec-le-readme-et-points-non-vérifiés)
- [5.8 Références de code et vérifications](#58-références-de-code-et-vérifications)
- [Résumé factuel](#résumé-factuel)

## 5.1 Résumé et concepts d'IA

EventBase transforme une conversation en **événements structurés** : à chaque **fenêtre** de messages, un modèle de langage (« modèle EventBase ») reçoit un prompt qui contient l'extrait et doit répondre par un **tableau JSON** ; le code valide, filtre et normalise chaque objet, puis stocke chaque événement comme un point vectoriel (texte d'embedding + métadonnées). La découverte et le stockage sont donc une chaîne **LLM → validation déterministe → embedding → base vectorielle** (`src/features/eventbase/eventbase-workflow.js:809-924`, `src/features/eventbase/eventbase-extractor.js:602-790`, `src/features/eventbase/eventbase-store.js:489-589`).

Le reste du dispositif est un **harnais déterministe** autour de cet appel : fenêtres rejouables, empreintes de messages, marqueurs de lecture, files d'attente, délais, reprises, remplacement des événements d'une fenêtre relue. Une grande partie de la fiabilité — et des limites — vient de ce harnais, pas du modèle.

### 5.1.1 Trois constats structurants pour la suite

1. **La « mémoire consciente » (memory-aware extraction) n'ajoute aucun appel LLM, mais elle ajoute des appels.** Avant chaque fenêtre, le code lit des événements déjà stockés (lecture de plage par position + recherche sémantique) et envoie ces événements dans le prompt. La lecture « similaire » **embede la requête** : dès que l'extrait donne au moins un morceau à rechercher, au moins un appel d'embedding par fenêtre, jusqu'à `eventbase_max_search_pieces` (4 par défaut) appels d'embedding et autant de recherches, plus 1 à 2 requêtes de listing ; la lecture récente a lieu même sans morceau, la recherche similaire n'embedde rien si le texte nettoyé ne donne aucun morceau, et un cache hit peut éviter l'embedding. La formulation du README « Aucun appel modèle en plus : une lecture de la base et quelques centaines de tokens par fenêtre » (`README.md:562`) est donc **vraie pour le modèle d'extraction** mais **trop large** comme coût total. Détail et références en 5.7.1.
2. **`state_basis` n'est pas piloté uniquement par « Character state hints ».** Le prompt intégré demande `state_basis` dès que **l'un** des trois réglages `eventbase_state_hints`, `eventbase_character_evolution` ou `eventbase_sensory_memory` est actif ; `eventbase_character_evolution` étant actif par défaut, `state_basis` est demandé par défaut même si `eventbase_state_hints` est coupé. Condition exacte et lignes en 5.4.3.
3. **Les profils mémoire par personnage ou par livre ne concernent pas l'extraction.** Ils ne s'appliquent qu'à la préparation de la réponse (récupération/injection) : le code n'y recopie que des réglages de rappel (`src/shared/memory-profiles.js:2-39`, `src/index.js:586-591`). Le README le dit d'ailleurs (`README.md:574`).

### 5.1.2 Concepts d'IA mobilisés

| Concept | Ce que fait le code | Nature | Réf. principale |
|---|---|---|---|
| Extraction structurée par LLM | Une requête par fenêtre, réponse attendue : un tableau JSON d'événements ; pas de `response_format` forcé, car la sortie racine est un tableau | LLM | `src/features/eventbase/eventbase-extractor.js:171-173`, `:602-624` ; `src/features/eventbase/prompts-i18n.js:736-799` |
| Schéma et vocabulaire contrôlés | 18 `event_type`, `importance` 1–10, champs obligatoires/optionnels, sortie JSON validée ensuite | Prompt + règles déterministes | `src/features/eventbase/eventbase-schema.js:27-46`, `:274-373` ; `src/features/eventbase/prompts-i18n.js:742-791` |
| Fenêtrage / découpage (chunking) | Grille stable : fenêtre d'accueil (message 0), puis fenêtres de `windowSize` messages, pas `windowSize − overlap` ; le découpage par budget de tokens se fait **à l'intérieur** d'une fenêtre logique | Déterministe | `src/features/eventbase/eventbase-window-grid-core.js:24-47` ; `src/features/eventbase/eventbase-workflow.js:118-126` |
| Ingénierie de prompt | Rôle, règles absolues, langue, consignes de zéro événement, exception pour les scènes intimes, blocs de raisonnement « contexte seulement », schéma, exemples, rappel de format en fin de prompt | LLM / prompt | `src/features/eventbase/prompts-i18n.js:604-861` |
| Jugement / notation par le LLM | Le modèle note `importance` et choisit les événements ; le code applique ensuite un seuil et un plafond | LLM + seuil déterministe | `src/features/eventbase/prompts-i18n.js:742-776` ; `src/features/eventbase/eventbase-workflow.js:915-919` |
| Embeddings | Chaque événement devient un texte d'embedding (`buildEmbedText`) puis un point vectoriel ; l'embedding est calculé par le backend/plugin ou, sous TauriTavern, dans le WebView via le transport intégré pour les sources WebView (voir 7.2.2) ; `transformers` reste hors WebView | Modèle d'embedding | `src/features/eventbase/eventbase-schema.js:385-399` ; `src/features/eventbase/eventbase-store.js:494-540`, `:574` |
| RAG « à l'écriture » (mémoire consciente) | Les événements stockés proches sont montrés au modèle d'extraction pour qu'il saute les répétitions (`known`) et relie les faits modifiés (`updates`) | LLM + recherche | `src/features/eventbase/eventbase-memory-neighbors.js:26-66` ; `src/features/eventbase/eventbase-memory-neighbors-core.js:34`, `:143-171` |
| Supersession / liens de mise à jour | Une fenêtre relue remplace ses anciens événements ; les liens StoryArc, `updates` et les épingles suivent vers l'événement correspondant, ou sont retirés | Déterministe | `src/features/eventbase/eventbase-window-replacement-core.js:89-115`, `:221-281` |
| Extraction d'états et de traits | `state_basis`, `evolution`, `sensory_detail`, `habit`, `informed_characters`, `resolved_threads` : le modèle distingue fait observé, croyance, rapport, information privée | LLM + validation | `src/features/eventbase/prompts-i18n.js:780-791` ; `src/features/eventbase/eventbase-schema.js:314-371` ; `src/shared/character-evolution.js:13-44` |
| Détection de langue par script | Langue de l'histoire lue sur les 200 derniers messages ; variante CJK du prompt ; avertissement si un extrait non-CJK contient du CJK | Heuristique déterministe | `src/features/eventbase/story-language.js:17-29` ; `src/features/eventbase/prompts-i18n.js:107-115`, `:158-169` |
| Routage conditionnel de modèle | Un profil secondaire (OpenRouter/connection profile) traite les extraits de 2 messages au plus sous une limite de caractères | Déterministe + LLM | `src/features/eventbase/eventbase-extractor.js:594-600` |
| Fiabilité d'appel LLM | File par connexion, délai adaptatif, fractionnement des fenêtres expirées, re-sends, disjoncteur d'échecs, pipeline extraction/insertion | Ingénierie | `src/features/eventbase/eventbase-extractor.js:233-265`, `:353-359` ; `src/features/eventbase/eventbase-workflow.js:742-751`, `:1186-1410` |
| Empreintes et reprise | Hash djb2 du nom + des mots, occurrences répétées distinguées, empreintes de fenêtre, journal des fenêtres lues + « tip » | Déterministe | `src/features/eventbase/eventbase-message-hash.js:38-93` ; `src/features/eventbase/eventbase-store.js:1255-1317`, `:1552-1595` |

### 5.1.3 Ce qui est déterministe (à ne pas confondre avec de l'IA)

- **Fenêtrage** : la grille est calculée à partir des positions des messages ; une fenêtre a toujours les mêmes bornes d'un run à l'autre (`src/features/eventbase/eventbase-window-grid-core.js:12-24`, `:41-48`).
- **Filtres** : `importance` minimale avant stockage, plafond d'événements par fenêtre, dédoublonnage des événements identiques dans une réponse, fusion des `concepts` dans `keywords` (`src/features/eventbase/eventbase-workflow.js:915-919` ; `src/features/eventbase/eventbase-extractor.js:752-761` ; `src/features/eventbase/eventbase-schema.js:319-331`).
- **Validation** : `event_type` inconnu → `other`, `importance` bornée, `summary` vide → événement rejeté, dates non ISO → `null`, `sub_tags` vérifiés contre les listes de noms (`src/features/eventbase/eventbase-schema.js:274-373`).
- **Identifiants et hachage** : `event_id` horodaté, hash de point sur 53 bits, empreintes de fenêtres triées (`src/features/eventbase/eventbase-extractor.js:768-784` ; `src/features/eventbase/eventbase-store.js:1884-1896` ; `src/features/eventbase/eventbase-window-record-core.js:19-22`).
- **Sécurité de relecture** : une fenêtre déjà lue n'est pas relue sauf si un de ses messages a changé ou si l'utilisateur demande une relecture (`src/features/eventbase/eventbase-workflow.js:607-663` ; `src/features/eventbase/eventbase-store.js:1552-1574`).
- **Épinglage Core Facts** : un événement `should_persist: true` et `importance ≥ 8` est épinglé automatiquement après insertion (`src/features/eventbase/eventbase-store.js:579-583` ; `src/features/collections/eventbase-pins.js:24`, `:99-103`).

### 5.1.4 Ce que l'extraction ne fait pas

- Elle ne modifie ni les fiches de personnage ni les messages du chat : les nouveaux champs (`evolution`, `state_basis`, etc.) vivent dans les événements stockés (`src/features/eventbase/eventbase-schema.js:341-371` ; `README.md:589`).
- Il n'existe pas de **registre « humans »** ni de table de relations dans le schéma d'événement. Le suivi des personnages repose sur `characters`, `informed_characters`, `evolution`, `state_basis`, et sur des index calculés à la lecture côté récupération/diagnostics (`src/features/eventbase/eventbase-schema.js:308-316`, `:341-371` ; `src/features/eventbase/eventbase-state-core.js:68-109` ; `src/features/diagnostics/rp-review.js:40-56`). C'est une clarification demandée par la tâche : aucun concept `humans` n'est implémenté dans la chaîne d'extraction.
- L'extraction n'écrit pas `story_links` : les liens StoryArc des nouveaux événements sont ajoutés après le run par un autre module (`src/features/eventbase/eventbase-workflow.js:1508-1520`).
- Elle ne lance ni ghosting, ni Story State, ni injection : elle déclenche au plus leurs hooks de fin de run (voir 5.3.5).

## 5.2 Vue d'ensemble et déclencheurs

### 5.2.1 Schéma général

```mermaid
flowchart TD
    E1["Événements chat<br/>MESSAGE_SENT / RECEIVED / SWIPED / DELETED"] --> D["onChatEvent (debounce)"]
    E2["Nouveau chat + 1er message"] --> A
    E3["Réponse en cours + Ghosting"] --> B["runAutoSyncBeforeReply<br/>(run chronométré)"]
    B --> A["runAutoSync<br/>(un run à la fois)"]
    D --> A
    A --> S["synchronizeChat"]
    S --> I["runEventBaseIngestion"]
    E4["Actions manuelles<br/>Vectorize, Resume, Sync chat, /vf-vectorize"] --> C["runEventBaseBackfill /<br/>runEventBaseOnOpenChat"]
    C --> I
    I --> L["Extraction LLM par fenêtre<br/>(validation, filtres)"]
    L --> M["buildEmbedText<br/>+ insertVectorItems"]
    M --> Q[("Backend vectoriel<br/>Qdrant / Standard")]
    I --> R["Journal de fenêtres, tip,<br/>remplacement, reprise"]
    R --> Q
```

Les points d'entrée sont : les événements de chat (auto-sync), l'auto-sync avant réponse quand le ghosting est actif, la création automatique de collection pour un nouveau chat, et les actions manuelles (Vectorize Content, Resume, Sync chat, `/vf-sync`, `/vf-vectorize`, reprise des fenêtres en échec) (`src/index.js:978-1000` ; `src/features/eventbase/eventbase-chat-sync.js:320-456` ; `src/features/eventbase/content-vectorizer.js:392-406`, `:824-860`, `:969-1018`).

### 5.2.2 Déclencheurs

| Déclencheur | Chemin de code | Effet et conditions | Réf. |
|---|---|---|---|
| `MESSAGE_SENT` | `noteUserMessageSent` puis `trigger('MESSAGE_SENT')` | Planifie l'auto-sync ; sert aussi de point d'entrée à l'auto-sync des nouveaux chats. Le popup d'auto-sync est supprimé pour ce déclencheur. | `src/index.js:996-997` ; `src/features/eventbase/eventbase-chat-sync.js:44`, `:100-118` |
| `MESSAGE_RECEIVED` | `trigger('MESSAGE_RECEIVED')` | Planifie l'auto-sync ; popup autorisé. | `src/index.js:998` ; `src/features/eventbase/eventbase-workflow.js:694-696` |
| `MESSAGE_SWIPED` | `trigger('MESSAGE_SWIPED')` | Planifie l'auto-sync ; la stabilité du dernier tour évite de lire une réponse encore swipable (voir 5.2.4) ; une fenêtre modifiée est remplacée à la relecture. | `src/index.js:999` ; `src/features/eventbase/eventbase-workflow.js:102-108` |
| `MESSAGE_DELETED` | `rewindStoryState` + `noteMessagesDeleted` + `trigger('MESSAGE_DELETED')` | Purge les événements de la fin supprimée sur un instantané, planifie l'auto-sync ; `rewindStoryState` concerne Story State. | `src/index.js:989-992` ; `src/features/eventbase/eventbase-chat-sync.js:204-232` |
| `CHAT_CREATED` | `noteChatCreated` | Retient l'identifiant du chat créé pour l'éligibilité « nouveau chat ». | `src/index.js:994` ; `src/features/eventbase/eventbase-chat-sync.js:85-87` |
| `CHAT_CHANGED` | Remise à zéro de l'état « nouveau chat », rafraîchissement de l'UI, toast de branche | **Ne lance pas d'extraction.** La reprise après ouverture d'un chat passe par Sync chat, Vectorize ou un futur événement d'auto-sync. | `src/index.js:995`, `:1004-1012` |
| Auto-sync avant réponse | `runAutoSyncBeforeReply`, seulement si `isGhostingOn(settings)` | Lance un run chronométré sous le Retrieval timeout, en parallèle de la recherche ; la réponse attend ce run avant le résumé et le ghosting. | `src/features/eventbase/eventbase-reply.js:225-259` ; `src/features/eventbase/eventbase-chat-sync.js:540-574` |
| Auto-sync nouveaux chats | `pendingStart` créé au premier message ; `startNewChatAutoSync` | Chat sans collection propre, non branché, premier message utilisateur, et ≤ 4 messages ou création signalée par l'hôte. Crée la collection, active l'auto-sync et pose le marqueur à 0. | `src/features/eventbase/new-chat-auto-sync-core.js:6-26` ; `src/features/eventbase/eventbase-chat-sync.js:342-377` ; `src/features/eventbase/new-chat-auto-sync.js:22-40` |
| Activation d'« Auto-sync this chat » | `catchUpBeforeAutoSync` puis `stampAutoSyncMarker` | Demande quoi faire du retard (≥ 5 fenêtres) ; pose le point de départ ; n'extrait pas au moment où l'interrupteur s'allume sans choix « plus ancien ». | `src/features/settings-panel/settings-panel.js:547-579` ; `src/features/eventbase/content-vectorizer.js:862-889` ; `src/features/eventbase/eventbase-store.js:1128-1156` |
| Vectorize Content | `startVectorization`, `resumeChat`, `askVectorizeChoice`, `readStretchAgain` | Première lecture, Catch up, Start over, New collection, fichier `.jsonl`, ou relecture d'une plage. | `src/features/eventbase/content-vectorizer.js:392-418`, `:423-441`, `:590-613` |
| Sync chat / `/vf-sync` | `syncOpenChat` | Compte les messages non lus, demande la plage, lit ce qui est accepté. | `src/features/eventbase/content-vectorizer.js:969-1018` ; `src/features/slash-commands/slash-commands.js:134-145` |
| `/vf-vectorize` | `vectorizeOpenChatStretch` | Lit une plage par identifiants de message ; `again=true` relit les fenêtres en les remplaçant. | `src/features/eventbase/content-vectorizer.js:1148-1192` ; `src/features/slash-commands/slash-commands.js:143-172` |
| Retry failed windows | `recoverFailedWindows` | Relit uniquement les fenêtres en échec encore identifiables montrées par la couverture, après confirmation. | `src/features/eventbase/content-vectorizer.js:824-860` ; `src/features/diagnostics/diagnostics-dialog.js:324-328` |

**Portes d'entrée communes** : l'interrupteur maître `enabled` est vérifié avant de planifier (sinon aucun événement n'appelle `runAutoSync`) et à nouveau dans `synchronizeChat` (`src/index.js:980-984` ; `src/features/eventbase/eventbase-chat-sync.js:323-326`). Ensuite, seules la **collection en usage** et la **collection dont l'auto-sync est activé** écrivent (`src/features/eventbase/eventbase-chat-sync.js:340-393`). Une collection en pause (`isCollectionEnabled` faux) fait sortir l'ingestion sans rien lire (`src/features/eventbase/eventbase-workflow.js:374-377`). Un seul run d'auto-sync à la fois : un appel arrivé pendant un run le rejoint, sauf si un nouveau chat attend d'être traité, auquel cas il est rejoué à la fin (`src/features/eventbase/eventbase-chat-sync.js:469-502`). Une récupération de fenêtres en échec bloque l'auto-sync de la **même collection** (`src/features/eventbase/eventbase-chat-sync.js:388-389`, `:653-659`).

### 5.2.3 Point de départ, marqueur et « reprise »

- **Marqueur d'auto-sync** (`autoSyncStartMarker`) : posé quand l'interrupteur s'allume. Il vaut `max(source_window_end) + 1` des événements stockés, ou un plancher choisi (`floor`), ou la longueur du chat pour « Keep up from here » (`autoSyncFromHere`) (`src/features/eventbase/eventbase-store.js:1102-1156`). Le début de lecture est reculé d'un message si le marqueur tombe sur une réponse (un tour commence au message utilisateur) (`src/features/eventbase/eventbase-store.js:1077-1088`).
- **Grille d'auto-sync** : elle démarre toujours sur la grille du marqueur, quelle que soit la taille de fenêtre qui l'a posé (`autoSyncTurnWindowsStart`) (`src/features/eventbase/eventbase-store.js:1090-1100`).
- **Recul du marqueur** : si le chat a raccourci ou si le dernier message lu avant le marqueur a changé (swipe), le marqueur recule pour relire le tour concerné (`src/features/eventbase/eventbase-store.js:997-1051` ; `src/features/eventbase/eventbase-workflow.js:450-453`).
- **Plancher « Keep up from here »** : les messages avant le plancher comptent comme lus ; aucune fenêtre antérieure n'est relue (`src/features/eventbase/eventbase-workflow.js:2040-2056`, `:2115-2118`).
- **Après rechargement** : la progression vit dans les métadonnées de collection (`eventbaseProgress`), les fenêtres lues dans `extractedWindows`, les échecs dans `unfinishedWindows`, le tip dans `vectorizationTip` ; la reprise relit ce point via `loadEventWindows` / `ensureVectorizationTip` (`src/features/eventbase/eventbase-store.js:40-70`, `:117-150`, `:1627-1730`). La « reprise » n'est pas un déclencheur automatique à l'ouverture : c'est Sync chat, Resume, ou l'auto-sync au prochain événement de chat.

### 5.2.4 Stabilité du dernier tour (settle/commit lag)

L'auto-sync ne lit pas le dernier tour tant qu'il peut encore être swipé. `getCommitBoundary` renvoie un **nombre de messages éligibles** : si le dernier message est une réponse, on retient toute la fenêtre d'auto-sync (2 messages par défaut) ; si le dernier message est celui de l'utilisateur, on ne retient que ce message — le tour précédent est alors « stabilisé » et lisible (`src/features/eventbase/eventbase-workflow.js:81-108`). Le réglage `eventbase_autosync_settle_lag` est actif par défaut ; seul `false` le désactive (`src/index.js:346-354` ; test `tests/eventbase-settle-lag.test.js:55-110`). Le statut « à jour » et l'auto-sync utilisent la même frontière (`src/features/eventbase/eventbase-workflow.js:2195-2227`).

Quand le ghosting est actif, c'est **avant la réponse** que le tour qui vient d'être stabilisé doit être lu, pour pouvoir sortir du prompt : `runAutoSyncBeforeReply` lance alors un run chronométré (voir 5.3.2).

## 5.3 Ordre d'exécution

### 5.3.1 Chemin auto-sync après un événement de chat

1. Chaque événement (`MESSAGE_SENT`, `MESSAGE_RECEIVED`, `MESSAGE_SWIPED`, `MESSAGE_DELETED`) vérifie l'interrupteur maître, mémorise le dernier déclencheur dans `_lastChatTriggerEvent`, puis appelle le gestionnaire **débouncé** `onChatEvent` (`src/index.js:979-1000`). Le débounce (`debounce_timeout.relaxed`, valeur fournie par l'hôte) regroupe des événements rapprochés ; le dernier déclencheur gagne (`src/index.js:565-570`) — c'est lui qui décide de supprimer ou non le popup.
2. `onChatEvent` appelle `runAutoSync(settings, trigger)`. Si un run d'auto-sync est en cours et qu'il n'est pas un run avant réponse déjà expiré, l'appel s'y joint ; si un démarrage de nouveau chat est en attente (`pendingStart.sent`), il sera rejoué après la fin du run (`src/features/eventbase/eventbase-chat-sync.js:469-502`).
3. `runAutoSync` attend d'abord la fin des purges de messages supprimés déjà en cours, puis appelle `synchronizeChat` (`src/features/eventbase/eventbase-chat-sync.js:481-500`).
4. `synchronizeChat` vérifie : chat ouvert, UUID, collection en usage, auto-sync de cette collection, absence de récupération concurrente (`src/features/eventbase/eventbase-chat-sync.js:320-393`). Si un nouveau chat est en attente, il vérifie le backend, crée la collection, active l'auto-sync et marque le point de départ (`src/features/eventbase/eventbase-chat-sync.js:342-377`).
5. Il appelle `runEventBaseIngestion` avec `isAutoSync: true`, la collection en usage imposée (`collectionIdOverride`), la taille de fenêtre **auto-sync** (`turns × 2`, plafonnée 1–20 tours), **un chevauchement de 0**, et le signal du run avant réponse s'il y en a un (`src/features/eventbase/eventbase-chat-sync.js:397-416` ; `src/features/eventbase/eventbase-workflow.js:76-79`).
6. Au retour, les fenêtres inachevées sont signalées **une fois par chat** (`chatsWarnedOfUnfinishedWindows`) ; une erreur de modèle, de clé ou de budget met l'auto-sync de la collection en pause avec un message collant (`src/features/eventbase/eventbase-chat-sync.js:56-77`, `:449-455`).

### 5.3.2 Auto-sync avant réponse (ghosting)

1. Dans le pas de réponse (`vecttauri_rearrangeChat`), le code purge d'abord les événements des messages supprimés en fin de chat, puis, **si le ghosting est actif**, lance `runAutoSyncBeforeReply(settings, retrievalTimeoutMs)` en parallèle de la recherche EventBase (`src/features/eventbase/eventbase-reply.js:225-231`). `isGhostingOn` exige ghosting **et** Summarizer Injection, et pas d'isolation de branche (`src/features/eventbase/summarizer-injection.js:153-155`).
2. `runAutoSyncBeforeReply` crée un `TimedRun` de limite = Retrieval timeout. Il attend la fin d'un éventuel auto-sync en cours (celui-ci a lu le chat sans le message qui vient d'être envoyé), puis démarre le sien ; si le délai est consommé pendant l'attente, il ne démarre rien (`src/features/eventbase/eventbase-chat-sync.js:554-564`).
3. Chaque appel d'extraction et chaque insertion sont des **étapes** de ce run ; une étape d'extraction en échec **termine le run** (pas de passe de re-send), une insertion en cours finit et écrit sa fenêtre, et rien d'autre ne démarre (`src/features/eventbase/eventbase-workflow.js:237-261`, `:742`, `:869-877`, `:1266-1272` ; tests `tests/eventbase-ingestion-stop.test.js:150-236`).
4. Si le run expire, la réponse part quand même avec les messages non lus ; un toast l'explique une fois par chat (`src/features/eventbase/eventbase-chat-sync.js:525-538`, `:565-573`). L'auto-sync après la réponse relira les fenêtres restantes.
5. La réponse attend ce run avant de charger l'état de lecture pour le ghosting et avant le Summarizer (`src/features/eventbase/eventbase-reply.js:246-276`). **Sans ghosting**, l'auto-sync n'est pas attendu par la réponse ; il suit son débounce.

### 5.3.3 Ingestion : préparation (commun à tous les chemins)

Soit `runEventBaseIngestion` (`src/features/eventbase/eventbase-workflow.js:320-700`).

1. **Signal d'arrêt** : celui du run chronométré avant réponse, sinon le Stop utilisateur, sinon un `AbortController` local relié au bouton Stop du panneau. En run chronométré, une insertion en vol ne porte pas le signal et va jusqu'au bout ; sous le Stop utilisateur, elle porte le signal et peut être annulée (`src/features/eventbase/eventbase-workflow.js:321-329`).
2. **Collection cible** : `collectionIdOverride` (auto-sync, archive, New collection), sinon la collection en usage du chat, sinon une erreur si aucune collection n'est en usage ; l'ID n'est jamais recalculé depuis le nom du personnage, pour éviter les collections par-personnage en groupe (`src/features/eventbase/eventbase-workflow.js:330-354`).
3. **Garde-fous de cible** : un run de récupération vérifie clé de registre, UUID et chat ; un run de relecture compare le chat, l'UUID, la collection et la clé à l'instantané. Sinon, erreur avant toute lecture (`src/features/eventbase/eventbase-workflow.js:356-369`). Le run pose ensuite la collection en usage dans le chat s'il n'est pas déjà une archive ou une récupération (`:370-372`).
4. **Réglages de run** : taille de fenêtre et chevauchement (`windowParamsOf`), importance minimale de stockage, concurrence maximale 8, file d'appels du modèle EventBase, mode pipeline (par défaut) ou séquentiel, activation de la mémoire consciente (`src/features/eventbase/eventbase-workflow.js:379-399`).
5. **Messages** : si vide, arrêt immédiat. Sinon `distinguishRepeats` numérote les messages identiques par rang d'apparition ; les fenêtres en échec suivent les renommages ; la langue de l'histoire est lue (`src/features/eventbase/eventbase-workflow.js:401-407` ; `src/features/eventbase/eventbase-message-hash.js:56-69`).
6. **Contrôles de cohérence** : capture du marqueur d'auto-sync ; chargement des fenêtres montrées par les événements ; si la collection est vide alors que le journal disait des fenêtres lues, le journal est remis à zéro ; un toast prévient l'utilisateur seulement si le journal était tronqué ou comptait au moins 5 fenêtres lues, sinon le journal console suffit (`src/features/eventbase/eventbase-workflow.js:227-235` ; `src/features/eventbase/eventbase-store.js:238`) ; si aucun événement n'existe, `hasNoEventsYet` est posé ; si l'auto-sync a été coupé entre-temps, arrêt (`src/features/eventbase/eventbase-workflow.js:409-443`).
7. **Nettoyage de la fin supprimée** (auto-sync) : les événements des messages supprimés en fin de chat sont retirés ; le marqueur recule si le chat a raccourci ; la grille d'auto-sync et son plancher sont calculés (`src/features/eventbase/eventbase-workflow.js:445-460` ; `src/features/eventbase/eventbase-store.js:842-970`).
8. **Fenêtres en échec périmées** : les empreintes qui ne correspondent plus à aucune fenêtre du chat sont oubliées (`src/features/eventbase/eventbase-workflow.js:461-469`).
9. **Frontière de commit** : en auto-sync, seuls les messages jusqu'à `getCommitBoundary` sont éligibles ; en manuel, tout le chat (`src/features/eventbase/eventbase-workflow.js:471-480`).
10. **Sortie rapide auto-sync** : si la dernière fenêtre commitée est déjà lue, rien n'est lu (`:482-489`).
11. **Fenêtres** : en récupération, les fenêtres en échec sont retrouvées par `matchRecoveryWindows` et comparées aux fenêtres approuvées ; sinon `chatWindowsOf` construit la grille jusqu'à la frontière de commit. La plage `startFromMessage` / `endAtMessage` est ensuite appliquée, en conservant la numérotation du chat (`:491-523`). En manuel, un run dont toutes les fenêtres sont déjà lues s'arrête (`:525-532`).
12. **Filtre du marqueur** : en auto-sync, seules les fenêtres commençant au marqueur ou après sont gardées (`:534-564`).
13. **Panneau, avance rapide et tip** : les fenêtres déjà lues en tête sont sautées ; si le journal local est vide mais que la collection existe, le « tip » (plus haut `source_window_end` stocké) permet de sauter les fenêtres antérieures ; l'objet de remplacement des événements d'une fenêtre relue est créé (`:566-666`).
14. **Popup** : un toast d'auto-sync n'apparaît que s'il reste des fenêtres, si le déclencheur ne l'interdit pas (MESSAGE_SENT, avant-réponse) et si `eventbase_autosync_popup` n'est pas faux (`:688-700`).

### 5.3.4 Ingestion : boucle extraction → validation → insertion

1. **Orchestrateur** : un seul lot d'extraction en vol, une seule insertion en vol, un résultat d'extraction en attente au plus. L'insertion est lancée avant l'extraction à chaque tour pour libérer le slot ; en mode pipeline (défaut), l'insertion du lot N et l'extraction du lot N+1 se chevauchent. Le mode séquentiel n'est activé que par `eventbase_disable_pipeline === true` (`src/features/eventbase/eventbase-workflow.js:388-396`, `:1186-1309`).
2. **Départ d'un lot** : `CONCURRENCY = min(8, max(1, parallelWindows))` fenêtres sont lancées ensemble via `Promise.allSettled` ; chaque fenêtre est d'abord testée « déjà extraite » (sauf relecture) (`src/features/eventbase/eventbase-workflow.js:382`, `:809-834`).
3. **Préparation de l'appel** : au besoin, catalogue du modèle d'extraction (si un budget de tokens est configuré) ; en mémoire consciente, lecture des voisins stockés ; construction de l'appel ; attente de son tour dans la file de la connexion (urgent dans un run avant réponse) (`src/features/eventbase/eventbase-workflow.js:836-877`).
4. **Fractionnement** : si la fenêtre dépasse le budget d'entrée (`eventbase_input_tokens` / `eventbase_context_tokens`), `extractEvents` découpe la fenêtre en **morceaux contigus à frontières de messages**, appelle chaque morceau séparément, et n'utilise le résultat combiné qu'une fois tous les morceaux réussis ; le plafond d'événements reste celui de la fenêtre logique (`src/features/eventbase/eventbase-extractor.js:454-498` ; `src/shared/extraction-budget.js:3-50`).
5. **Appel LLM** : un message `user` contenant le prompt complet ; `postChatCompletion` avec `feature: eventBase`, `maxTokens`, température, délai, signal, style de paramètres (température, `max_completion_tokens`, reasoning effort) (`src/features/eventbase/eventbase-extractor.js:233-265` ; `src/features/llm-provider/llm-provider-call.js:320-336`).
6. **Contrôles de réponse** : raisonnement retiré, réponse coupée (`finishReason`, `cutReason`) ou JSON laissé ouvert → erreur de fenêtre ; puis parsing tolérant du tableau JSON ; en mémoire consciente, tri des marqueurs `known` et des liens `updates` ; validation de chaque événement ; plafond d'événements ; métadonnées d'ingestion (`src/features/eventbase/eventbase-extractor.js:630-784`).
7. **Échecs par fenêtre** : une fenêtre en échec n'est pas marquée lue, va sur le journal `unfinishedWindows` et peut être renvoyée dans le même run (deux passes supplémentaires, backoff 5 s puis 10 s). Une fenêtre déjà en échec au début du run n'est envoyée qu'une fois ; au-delà de 8 fenêtres en échec sans progrès, les passes s'arrêtent. Une erreur fatale (clé, budget, modèle, connexion) arrête le run (`src/features/eventbase/eventbase-workflow.js:56-62`, `:888-909`, `:1053-1071`, `:1311-1347`).
8. **Insertion** : quand un lot a des événements, `insertEvents` construit les textes d'embedding, envoie les points au backend, qui les embedde (plugin/hôte ou, sous TauriTavern, WebView pour les sources WebView), vérifie l'unicité des hashes, enregistre la collection et épingle les Core Facts éligibles ; jusqu'à 3 tentatives espacées de 5 s / 10 s, dans un budget partagé de requêtes (`src/features/eventbase/eventbase-workflow.js:993-1051` ; `src/features/eventbase/eventbase-store.js:489-589`). Chaque tour appelle `insertVectorItems`, qui applique sa propre boucle de 4 tentatives (5 s → 8 s) et peut hedger (3 requêtes maximum, budget total de 6 requêtes par lot) : les deux niveaux ne sont pas contradictoires (`src/features/vector-backend/vector-api.js:387-425, 520-581` ; `src/shared/insert-attempt-budget.js:14`).
9. **Finalisation d'un lot** : dans cet ordre strict — insertion, puis `markWindowExtracted` pour chaque fenêtre, puis `setVectorizationTip` pour chaque fin de fenêtre, puis remplacement des événements antérieurs de la fenêtre (`src/features/eventbase/eventbase-workflow.js:1082-1103`). Après insertion réussie, la fenêtre est marquée lue même si un Stop survient pendant l'insertion ; une fenêtre sans événement est marquée lue (sauf Stop) pour ne pas être repayée.
10. **Progression** : la barre avance au rythme des insertions, pas des réponses LLM ; le compteur d'événements est mis à jour (`src/features/eventbase/eventbase-workflow.js:1164-1184`).

### 5.3.5 Fin de run, effets de bord et transmissions

1. **Vérification de perte silencieuse** (backend Qdrant uniquement) : si le nombre de points stockés dans la collection est devenu inférieur au nombre d'événements que ce run dit avoir insérés, le run échoue avec `insert_verification_failed` ; une erreur réseau de la sonde est seulement journalisée (`src/features/eventbase/eventbase-workflow.js:1412-1458`).
2. **Verdict** : fenêtres expirées, fenêtres en échec, ou succès avec le compte d'événements et, en mémoire consciente, le nombre d'événements sautés comme connus et liés comme mises à jour ; le panneau affiche en rouge/jaune/vert en conséquence (`src/features/eventbase/eventbase-workflow.js:1460-1487`).
3. **`endRun`** : fait glisser les liens StoryArc et les liens `updates` des événements remplacés vers leurs remplaçants, puis annonce la fin du run (`src/features/eventbase/eventbase-workflow.js:665-686` ; `src/features/eventbase/eventbase-store.js:686-728`). L'annonce déclenche chez les écouteurs : API publique, Entity-Lore, Living Lore, suggestion de fusion d'entités StoryArc (`src/index.js:107-129`).
4. **Story State** : un hook `onExtractionRun` est appelé après un run d'auto-sync ayant traité au moins une fenêtre si `story_state_enabled` ; un hook `onFullIngestionRun` après une ingestion manuelle complète réussie s'il est actif (`src/features/eventbase/eventbase-workflow.js:675-679`, `:1491-1506`). La logique Story State elle-même est hors périmètre de cette section.
5. **StoryArc** : si `story_arc_mode_enabled` et que des événements ont été insérés, les liens des nouveaux événements sont demandés en arrière-plan, sauf en relecture de plage où ils sont laissés à l'appelant (`src/features/eventbase/eventbase-workflow.js:1508-1520`).
6. **Événement UI** : `vectfox:eventbase-synced` est émis sur le document (`src/features/eventbase/eventbase-workflow.js:1522-1528`), ce qui met à jour la page AutoSync et déclenche une sauvegarde locale si `eventbase_auto_backup` est actif (`src/features/settings-panel/rp-options.js:171-173`).
7. **Résultat** : `{ eventsExtracted, windowsProcessed, windowsSkipped, windowsTimedOut, windowsFailed, memoryKnown, memoryLinked, firstFailureDetail, rejectionCauses, insertedEventIds, eventIdsWithMovedLinks }` (`src/features/eventbase/eventbase-workflow.js:1530`).

### 5.3.6 Chemins manuels

- **Vectorize Content** ouvre un dialogue, vérifie la config LLM (`validateLLMConfig`), choisit la source (chat ouvert ou fichier `.jsonl`), la plage, la taille de fenêtre, le chevauchement, la concurrence, le nettoyage de texte (`src/features/eventbase/content-vectorizer.js:282-301`, `:355-389` ; `src/features/eventbase/content-vectorizer-markup.js:176-186`). Pour le chat ouvert, sans collection le run crée la première ; avec collection, le dialogue propose **Catch up / Start over / New collection**, ou **Read windows already read again** s'il est coché (`src/features/eventbase/content-vectorizer.js:345-360`, `:392-441`).
- **Catch up / Resume** ne réinitialisent pas le journal : seules les fenêtres contenant des messages non lus sont lues, à la taille de fenêtre que la collection a mémorisée (`src/features/eventbase/content-vectorizer.js:438-466`).
- **Start over** vide la collection (et ses liens, et réaffiche les noms masqués par StoryArc), puis relit le chat à la taille du dialogue ; le marqueur d'auto-sync est conservé (`src/features/eventbase/content-vectorizer.js:527-560` ; `src/features/eventbase/eventbase-store.js:1426-1500`).
- **Read again** relit toutes les fenêtres de la plage sur la grille où elles ont été lues (`gridStartOf` / plan de relecture), en remplaçant leurs événements ; une fenêtre relue sans événement voit ses anciens événements retirés ; la mémoire consciente est exclusivement désactivée pour ce type de run (`src/features/eventbase/content-vectorizer.js:590-613` ; `src/features/eventbase/eventbase-workflow.js:397-399` ; tests `tests/eventbase-read-range-again.test.js:184-347`).
- **Sync chat** compte les non-lus, demande la plage (plus anciens / plus récents / tout), refuse si le chat change, puis lit la plage acceptée ; après « Keep up from here », il lit à partir du marqueur (`src/features/eventbase/content-vectorizer.js:969-1018`).
- **Reprise des fenêtres en échec** : `extractionCoverage` calcule les fenêtres en échec encore identifiables, les passages lus sans mémoire, le total et le nombre de messages lus ; `recoverFailedWindows` relance uniquement ces fenêtres, avec `parallelWindows = 1`, après confirmation (`src/features/eventbase/extraction-coverage.js:57-74` ; `src/features/eventbase/content-vectorizer.js:824-860` ; `src/features/eventbase/recovery-windows.js:5-27`).

### 5.3.7 Tableau des branches d'échec, d'arrêt et de reprise

| Situation | Comportement code | Trace / conséquence | Réf. |
|---|---|---|---|
| Erreur fatale LLM (clé, budget, modèle, connexion) | Le run s'arrête ; en auto-sync, la collection est mise en pause selon la cause (clé/budget/modèle) avec toast collant ; en manuel, erreur affichée | Fenêtres non lues conservées sur `unfinishedWindows` ; reprise au run suivant | `src/features/eventbase/eventbase-extractor.js:97-119` ; `src/features/eventbase/eventbase-chat-sync.js:62-77`, `:417-436` |
| Erreur ou délai par fenêtre | Fenêtre non marquée lue ; marquée `unfinishedWindows` ; jusqu'à 2 passes de renvoi (5 s, 10 s) ; 1 envoi si déjà en échec au début | Toast sticky si des fenêtres restent en échec ; coverage les retrouve si les messages sont intacts | `src/features/eventbase/eventbase-workflow.js:176-193`, `:880-909`, `:1053-1071`, `:1311-1347` |
| Fenêtre expirée et `eventbase_timeout_split_limit > 0` | Jusqu'à N fenêtres découpées en deux moitiés non récursives ; chaque moitié doit réussir ; pas de découpage dans un run avant réponse | Coût accru ; quota consommé même en cas d'échec de la moitié | `src/features/eventbase/eventbase-extractor.js:467-481` ; `src/features/eventbase/eventbase-workflow.js:740-751`, `:869-877` |
| Fenêtre tronquée (limite de tokens ou filtre) | Erreur de fenêtre, même si le parseur a pu lire des objets complets | Fenêtre relue | `src/features/eventbase/eventbase-extractor.js:121-169`, `:628-638` ; `tests/eventbase-extractor-unusable-replies.test.js:121-156` |
| Réponse sans événement valide | Erreur de fenêtre ; une réponse `[]` reste un succès « zéro événement » | Fenêtre non marquée dans le premier cas | `src/features/eventbase/eventbase-extractor.js:741-750`, `:681-686` ; `tests/eventbase-extractor-unusable-replies.test.js:178-196` |
| Échec d'insertion | 3 tentatives (5 s, 10 s), budget de requêtes partagé ; erreur non réversible = fatale ; épuisement = `insert_failed_max_retries` | Les fenêtres du lot restent non lues | `src/features/eventbase/eventbase-workflow.js:967-1051` |
| Perte silencieuse (Qdrant) | `insert_verification_failed` | Panneau rouge ; rien n'est marqué lue pour le lot concerné | `src/features/eventbase/eventbase-workflow.js:1412-1458` |
| Stop utilisateur | Les appels d'extraction et insertions en vol portent le signal et s'annulent ; une insertion qui aboutit malgré tout marque sa fenêtre ; les fenêtres non acquises restent à relire | Panneau « Stopped by user » ; counts sauvegardés | `src/features/eventbase/eventbase-workflow.js:321-329`, `:1224-1244` ; `tests/eventbase-ingestion-stop.test.js:238-289` |
| Run avant réponse expiré | Annule les appels d'extraction, laisse finir les insertions en vol, ne démarre plus rien ; la réponse continue ; l'auto-sync d'après réponse relit le reste | Toast unique par chat ; étapes listées dans la console | `src/features/eventbase/eventbase-chat-sync.js:515-538`, `:554-574` ; `tests/eventbase-ingestion-stop.test.js:170-216` |
| Suppression en fin de chat | Purge des événements dont la fenêtre atteint la fin ; refus si un message du milieu a été supprimé ou si un résumé a remplacé des messages ; refus persistant dans le journal | Événements conservés et listés pour la page AutoSync/visualiseur | `src/features/eventbase/eventbase-deleted-messages-core.js:1-40`, `:119-150` ; `src/features/eventbase/eventbase-store.js:842-970` |
| Journal local perdu / collection importée sans pointeur | Repli sur le tip le plus haut stocké pour sauter les fenêtres antérieures ; pas de repli si un journal de fenêtres existe déjà | Risque de « 0 événement, N sautés » évité par la remise à zéro quand la collection est vide | `src/features/eventbase/eventbase-store.js:1215-1220` ; `src/features/eventbase/eventbase-workflow.js:412-436`, `:621-658` |
| Collection vidée ou supprimée à l'extérieur | Le journal est remis à zéro ; un toast n'est émis que si le journal était tronqué ou comptait au moins 5 fenêtres lues, sinon le journal console suffit | Le chat redevient « non lu » | `src/features/eventbase/eventbase-workflow.js:224-235`, `:412-432` |

## 5.4 Schéma, prompt, sortie et validation

### 5.4.1 Entrée : de la fenêtre à l'extrait

Pour chaque fenêtre, le code construit un extrait à partir des messages **avec du texte**, en ordre d'histoire : un résumé d'une source de messages est développé en les messages qu'il remplace (`src/shared/chat-messages.js:59-66` ; `src/shared/chat-messages-core.js:28-76`). Chaque message est rendu comme `speaker: texte` :

- `speaker` = `m.name` ou `User` / `Assistant` ;
- `texte` = `cleanText(m.mes).trim()`, où `cleanText` applique les motifs de nettoyage actifs de l'utilisateur (`src/features/eventbase/eventbase-extractor.js:530-544` ; `src/features/text-cleaning/text-cleaning.js:475-490`) ;
- si le message porte un raisonnement (`extra.reasoning` ou `reasoning`), un bloc `[REASONING — CONTEXT ONLY, for date/time/location; NOT a source of events]` est ajouté, tronqué à **600 points de code** (`src/features/eventbase/eventbase-extractor.js:60`, `:532-551`). Le prompt interdit d'en extraire un événement et n'autorise son usage que pour `DateTime`, `scene_time` et `locations` (`src/features/eventbase/prompts-i18n.js:721-734`).

Si l'extrait est vide après nettoyage, la fenêtre est sautée (aucun appel) (`src/features/eventbase/eventbase-extractor.js:555-558`). Le raisonnement **tronqué à 600 points de code** est tracé en clair dans les journaux de niveau trace, avec la longueur d'origine (`src/features/eventbase/eventbase-extractor.js:547-550`) ; le bloc complet n'est jamais journalisé, mais ce contenu tronqué peut déjà exposer du contenu privé.

### 5.4.2 Appel LLM

- **Un seul message `user`**, pas de message système ; le prompt entier est dans son contenu (`src/features/eventbase/eventbase-extractor.js:246-259`).
- **Pas de `response_format: json_object`** : le commentaire du code explique que la sortie attendue est un tableau de premier niveau et que forcer un objet JSON supprimerait des réponses valides (`src/features/eventbase/eventbase-extractor.js:171-173`). Le format est donc obtenu par le prompt et rattrapé par un parseur tolérant.
- **Paramètres** : `maxTokens` = `eventbase_max_tokens` ou repli 4096 ; température = `eventbase_temperature` ou 0,2 ; délai = `eventbase_timeout_ms` ou 60 000 ms ; signal du run ; `shouldNotifyUpstreamRejection: false` (c'est le run qui renvoie et qui nomme les causes en fin de course) (`src/features/eventbase/eventbase-extractor.js:233-264`). `resolveModelParameterStyle` décide d'envoyer la température (`should_send_temperature !== false`), d'utiliser `max_tokens` ou `max_completion_tokens`, et l'effort de raisonnement (`src/features/llm-provider/llm-provider-call.js:320-336`).
- **Délai adaptatif** : si `eventbase_adaptive_timeout_cap_ms` dépasse le délai fixe, le délai est `max(fixe, min(plafond, 1,5 × max des 8 derniers appels eventbase réussis ou expirés du même fournisseur et modèle))`, avec un plafond absolu de 300 000 ms (`src/features/eventbase/eventbase-extractor.js:236-244` ; `src/shared/extraction-timeout.js:2-12` ; tests `tests/extraction-timeout.test.js:9-37`).
- **Connexion** : `chat_provider` vaut `connection_profile`, `openrouter` ou `vllm`. Un provider inconnu arrête le run ; OpenRouter exige une clé (présence seule) et un modèle ; vLLM exige une URL et un modèle ; le profil vérifie ses propres paramètres (`src/features/eventbase/eventbase-extractor.js:273-321`, `:369-379`).
- **File d'attente** : chaque appel attend son tour sur la connexion du modèle EventBase ; un run avant réponse est urgent (`src/features/eventbase/eventbase-extractor.js:353-359` ; `src/features/eventbase/eventbase-workflow.js:868`, `:874-876`). La connexion et le modèle sont aussi ceux qui portent la limite de débit « Max calls / Per seconds » (défaut 60/60) (`src/index.js:179-180` ; `README.md:427`).
- **Test de connexion** : `testEventBaseConnection` réutilise l'appel d'extraction avec le prompt de test et des limites réduites (`src/features/eventbase/eventbase-extractor.js:381-393`).

### 5.4.3 Construction du prompt

#### Prompt intégré

Le prompt intégré est choisi selon la **langue de l'histoire** et le **tokenizer CJK** : `storyLanguageOf(mode, texte)` renvoie le mode `jieba`, `jieba_tw`, `tiny_segmenter`, `korean` seulement si le mode CJK est sélectionné **et** que l'histoire est effectivement CJK ; sinon `others`, qui écrit dans la langue de l'extrait (`src/features/eventbase/prompts-i18n.js:107-115` ; `src/features/eventbase/story-language.js:17-29`). La langue est lue sur les 200 derniers messages non système, débarrassés des blocs de raisonnement et de jeu (`src/features/eventbase/story-language.js:9-29`).

Le prompt intégré comporte (`src/features/eventbase/prompts-i18n.js:604-861`) :

| Bloc | Contenu | Réf. |
|---|---|---|
| Rôle et règles absolues | « story event archivist », extraire UNIQUEMENT les événements narrativement significatifs | `:604-610` |
| Règle 1 — langue | Tous les champs texte dans la langue de l'histoire ou dans la langue CJK du mode ; noms propres conservés ; exemples de bons/mauvais concepts | `:613-681` |
| Règle 2 — nombre | « au plus `{{maxCount}}` événements », ne pas inventer, ne pas dupliquer | `:688-691` |
| Règle 3 — zéro événement | Par défaut, extraire ; `[]` seulement si aucune interaction, révélation, mouvement relationnel ni information du monde ; **exception explicite** : ne pas extraire les scènes intimes elles-mêmes, seulement leurs conséquences durables | `:693-719` |
| Règle 4 — blocs de raisonnement | Contexte seulement ; jamais source d'événement ; utilisation limitée à `DateTime`, `scene_time`, `locations` | `:721-734` |
| Schéma de sortie | Tableau JSON uniquement ; tous les champs ; guide de notation par type ; règles de `characters`, `informed_characters`, `locations`, `DateTime`, `scene_time`, `items`, `concepts`, `sub_tags`, `keywords`, `open_threads`, `resolved_threads`, `should_persist` | `:736-791` |
| Exemples | `[]` pour une scène de remplissage, puis un événement complet dans la langue visée (un exemple par variante) | `:793-833` |
| Pied de prompt | En-tête `EXCERPT`, extrait, puis rappel final : « Return ONLY the JSON array now. Begin your reply with [ and end it with ] » | `:835-849` |

**Variante CJK / langue** : pour une histoire CJK, le prompt peut être précédé d'une ligne `DETECTED EXCERPT LANGUAGE: … You MUST write ALL string fields in that language` (`src/features/eventbase/eventbase-extractor.js:566-582`). Pour une histoire non-CJK dont une fenêtre contient du CJK, un avis (`STORY_LANGUAGE_NOTICE`) est ajouté avant le prompt et au point `{{storyLanguageNotice}}` du pied de prompt, pour éviter que la fenêtre ne soit écrite en chinois/japonais/coréen (`src/features/eventbase/prompts-i18n.js:158-169`, `:226-229` ; `src/features/eventbase/eventbase-extractor.js:583-586`).

#### Champs optionnels : condition exacte d'activation

Le code d'extraction passe trois booléens à `buildExtractionPrompt` : `settings.eventbase_state_hints === true`, `settings.eventbase_character_evolution === true`, `settings.eventbase_sensory_memory === true` (`src/features/eventbase/eventbase-extractor.js:570-579`). `buildExtractionPrompt` appelle ensuite `getEventBaseExtractionPrompt(mode, stateHints || evolution || sensory, evolution)` (`src/features/eventbase/eventbase-schema.js:469-475`). `getEventBaseExtractionPrompt` :

- ajoute la consigne `evolution` si et seulement si `evolution` est vrai (`src/features/eventbase/prompts-i18n.js:878-880`) ;
- ajoute la consigne `state_basis` si le second argument est vrai, c'est-à-dire si **au moins un** des trois réglages est actif (`src/features/eventbase/prompts-i18n.js:876-883`) ;
- n'ajoute ces consignes **que si le prompt intégré est utilisé** : un prompt personnalisé non vide remplace tout le gabarit et ne reçoit aucune de ces lignes (`src/features/eventbase/eventbase-schema.js:469-475`).

| Réglages actifs | `state_basis` demandé ? | `evolution` demandé ? | `sensory_detail` / `habit` demandés ? |
|---|---|---|---|
| Aucun des trois | Non | Non | Non |
| `eventbase_state_hints` seul | Oui | Non | Non |
| `eventbase_character_evolution` seul (défaut ON) | **Oui** | Oui | Non |
| `eventbase_sensory_memory` seul | **Oui** | Non | Oui |
| Plusieurs | Oui | Oui si évolution active | Oui si sensory actif |
| Prompt personnalisé | Non (sauf si le prompt le demande lui-même) | Non | Non |

Deux conséquences : (a) sur une installation par défaut (`eventbase_state_hints` et `eventbase_character_evolution` vrais), `state_basis` est **toujours demandé** ; (b) couper « Character state hints » tout en gardant « Character evolution » ne retire pas `state_basis` du prompt. C'est un **à nuancer** par rapport au README, qui associe la distinction croyance/rapport à « Character state hints » (`README.md:561`) — l'effet de récupération des indices d'état, lui, reste bien piloté par `eventbase_state_hints` (`src/features/eventbase/eventbase-memory-block.js:120-130`).

La ligne `sensory_detail` et `habit` est ajoutée par `buildExtractionPrompt` elle-même, uniquement si `sensory` est vrai et si aucun prompt personnalisé n'est utilisé (`src/features/eventbase/eventbase-schema.js:470-475`). `validateEvent` accepte ensuite ces champs, mais uniquement pour un événement `state_basis: "observed"` et sans `informed_characters` (`src/features/eventbase/memory-tiers.js:42-57`).

#### Prompt personnalisé et bloc mémoire

- Un prompt personnalisé non vide est utilisé à la place du prompt intégré ; seuls `{{maxCount}}`, `{{storyLanguageNotice}}` et `{{text}}` y sont substitués (`src/features/eventbase/eventbase-schema.js:469-481`). L'éditeur affiche le prompt intégré quand le réglage est vide (`src/features/settings-panel/settings-panel.js:2117-2133`). Le README le documente (`README.md:652-654`).
- Un prompt personnalisé doit donc demander lui-même les champs optionnels qu'il souhaite (`informed_characters`, `resolved_threads`, `state_basis`, `evolution`, `sensory_detail`, `habit`, etc.), ce que dit le README (`README.md:92`). **Nuance** : en mémoire consciente, le bloc `MEMORY` avec les règles `known` / `updates` est ajouté par `withMemoryBlock` **même à un prompt personnalisé** (`src/features/eventbase/eventbase-extractor.js:511-519`, `:569-579`) ; et si le prompt personnalisé ne contient pas `{{text}}`, l'extrait du chat n'est pas envoyé (le bloc mémoire est alors simplement préfixé). Ce sont des pièges de personnalisation.
- Le **bloc mémoire** (mémoire consciente) est inséré juste avant l'en-tête `EXCERPT` du prompt intégré (ou avant l'extrait dans un prompt personnalisé, sinon au début), avec un titre et trois règles dans la langue du mode de prompt (`src/features/eventbase/eventbase-extractor.js:500-519` ; `src/features/eventbase/prompts-i18n.js:163-224`). Chaque événement voisin est montré sur une ligne : identifiant `M<n>`, type, date, personnages, résumé, résultat éventuel (`src/features/eventbase/eventbase-memory-neighbors-core.js:116-137`). Le README résume les règles (`README.md:562`).

### 5.4.4 Sortie attendue et cas spéciaux

**Sans mémoire consciente** : un tableau JSON d'objets événement, ou `[]`. Le parseur retire d'abord les blocs de réflexion (`withoutThinking`), tolère les clôtures de code, la prose autour, le NDJSON, un objet qui enveloppe le tableau, plusieurs tableaux ; il déduplique les objets identiques et ignore les objets invalides en les comptant ; s'il ne trouve aucun enregistrement alors qu'il y a des objets non reconnus, il échoue (`src/features/llm-provider/llm-provider-call.js:997-1112`). Les clés d'identification sont `event_type`, `summary`, `importance` (`src/features/eventbase/eventbase-extractor.js:642-648`).

**Avec mémoire consciente** :

- `{"known": "M<n>"}` est un **marqueur**, pas un événement : il ne consomme pas le plafond d'événements. Un identifiant inconnu est ignoré avec un avertissement ; un marqueur seul valide est un « rien de nouveau » valide, la fenêtre est marquée lue ; un marqueur qui ne nomme aucun événement de la liste, sans autre événement, fait échouer la fenêtre pour qu'elle soit relue (`src/features/eventbase/eventbase-extractor.js:661-686` ; `src/features/eventbase/eventbase-memory-neighbors-core.js:143-171` ; tests `tests/eventbase-extractor-memory.test.js:103-118`).
- Un événement peut porter `"updates": "M<n>"` : le code le convertit en `event_id` de l'événement voisin ; une valeur inconnue ou un identifiant à la fois « connu » et « mis à jour » est ignorée avec un avertissement (`src/features/eventbase/eventbase-memory-neighbors-core.js:163-175`). Le champ est ensuite posé sur l'événement validé (`src/features/eventbase/eventbase-extractor.js:733-737`) ; il est stocké au schéma 1.7 (test `tests/eventbase-extractor-memory.test.js:120-127`).
- Sans bloc mémoire, un objet `{"known": ...}` n'est pas reconnu comme marqueur et échoue à la validation (`tests/eventbase-extractor-memory.test.js:115-118`).

**Citations et contradictions** : le prompt demande de « réutiliser exactement le libellé » d'un fil ouvert et de ne fermer un fil que si l'extrait le règle explicitement (`src/features/eventbase/prompts-i18n.js:789-790`) ; la validation retire simplement de `resolved_threads` tout libellé qui figure aussi dans `open_threads` (clé normalisée NFC, espaces, casse) et omet `resolved_threads` s'il est vide (`src/features/eventbase/eventbase-schema.js:333-337`, `:364-365`). Elle ne vérifie pas qu'un fil résolu était auparavant ouvert dans un événement antérieur.

### 5.4.5 Validation et normalisation (`validateEvent`)

Le validateur est **l'unique porte** d'entrée des événements produits par le LLM (`src/features/eventbase/eventbase-schema.js:274-373`). Règles principales :

| Champ | Règle code | Défaut / coercition | Réf. |
|---|---|---|---|
| `event_type` | Doit appartenir à `EVENT_TYPES` (18 valeurs) | Inconnu → `other` avec avertissement | `src/features/eventbase/eventbase-schema.js:27-46`, `:282-287` |
| `importance` | Nombre arrondi et borné 1–10 | Non numérique → 5 ; hors borne → borné | `:289-300` |
| `summary` | Chaîne non vide obligatoire | Sinon l'événement entier est rejeté (`ok: false`) | `:302-310` |
| `cause`, `result` | Chaînes, `trim` | `""` | `:355-356` |
| `characters`, `locations`, `items`, `concepts` | Listes de chaînes normalisées (`trim`, vides retirés, doublons retirés) | `[]` | `:308-311` ; `src/shared/string-list.js:11-16` |
| `informed_characters` | Optionnel : uniquement des chaînes, filtrées pour n'être que des noms présents dans `characters` (comparaison insensible à la casse) | Omis s'il est vide | `:312-316`, `:358` ; test `tests/eventbase-schema.test.js:105-113` |
| `keywords` | Liste normalisée, puis **ajout des `concepts`** non déjà présents | Fusionnés, dédoublonnés | `:317-331`, `:363` |
| `open_threads` | Liste normalisée | `[]` | `:333-334` |
| `resolved_threads` | Optionnel ; chaînes seulement, retirées si elles figurent dans `open_threads` (clé normalisée) | Omis s'il est vide | `:333-337`, `:365` ; `src/features/eventbase/eventbase-threads-core.js:6-8` |
| `sub_tags` | Objet nom → liste de marques ; seules `title` (dans `characters`) et `faction` (dans `locations`) sont connues ; clé alignée sur la casse du nom validé | `{}` ; inconnu/mal placé → retiré avec note | `:68-71`, `:236-263`, `:362` ; tests `tests/eventbase-schema.test.js:22-55` |
| `DateTime` | Optionnel ; clés `DateTime`, `dateTime`, `datetime`, `date_time` ; chaîne ISO-8601 dont la date existe réellement (test par aller-retour) | Non valide → `null` avec note ; date conservée en UTC | `:166-225`, `:339-348` ; tests `tests/eventbase-schema.test.js:58-103` |
| `source_datetime` | Ajouté si le jour calendaire d'origine diffère du jour UTC | Optionnel | `:340`, `:347-348` |
| `scene_time` | Chaîne verbatim, espaces réduits, tronquée à 100 points de code | `""` | `:350-354` |
| `should_persist` | Booléen strict (`true` seulement) | `false` | `:366` |
| `state_basis` | Optionnel : `observed`, `belief` ou `report` uniquement | Omis sinon | `:343` |
| `evolution` | Objet optionnel ; seulement si `state_basis: observed`, sans `informed_characters`, personnage dans `characters`, `kind` dans `change`, `redemption`, `temporary`, `deception`, `coercion`, `unexplained`, noms et textes bornés ; un changement durable sans `trigger` ni `motivation` est rétrogradé en `unexplained` | Omis si invalide | `src/shared/character-evolution.js:13-44` |
| `sensory_detail`, `habit` | Chaînes ≤ 160 points de code, sans `<` ni `>`, seulement si `state_basis: observed` et sans `informed_characters` | Omis sinon | `src/features/eventbase/memory-tiers.js:42-57` |
| `updates` | **Pas validé par `validateEvent`** : ajouté après coup par le flux mémoire consciente, à partir des marqueurs de la réponse | Omis sinon | `src/features/eventbase/eventbase-extractor.js:733-737` |

Le validateur **n'impose aucune longueur maximale au `summary`**, ni au nombre de `keywords`, `characters`, etc. Le prompt demande 2–8 phrases de résumé et 8–15 mots-clés, mais le code ne les borne pas ; seul `scene_time`, `evolution` et les détails sensoriels ont des bornes codées.

Après validation, `extractPart` :

1. journalise les avertissements de script sur cinq champs (`summary`, `cause`, `result`, `open_threads`, `resolved_threads`) sans rejeter l'événement (`src/features/eventbase/eventbase-extractor.js:198-202`, `:721-731`) ;
2. rejette la fenêtre entière si **tous** les candidats sont invalides — une réponse non vide n'est jamais considérée comme « zéro événement » (`:741-750`) ;
3. applique le plafond `maxCount` (`eventbase_max_events_per_window || 3`) aux candidats **valides**, triés par importance décroissante avec ordre de chat en cas d'égalité (`:752-761`) ;
4. remet les événements retenus en ordre de chat, attache les métadonnées et renvoie la liste (`:763-789`).

### 5.4.6 Champs dérivés, texte d'embedding et stockage

Chaque événement validé reçoit, côté extracteur, les métadonnées d'ingestion (`src/features/eventbase/eventbase-extractor.js:768-784`) :

| Champ dérivé | Valeur | Réf. |
|---|---|---|
| `event_id` | `eb_<horodatage>_<windowStart>_<index dans la réponse>_<aléa>` | `src/features/eventbase/eventbase-extractor.js:774` |
| `source_message_ids` | Positions des messages de la fenêtre | `:775` |
| `source_message_hashes` | Hashes des messages de la fenêtre | `:776` |
| `source_window_start`, `source_window_end` | Bornes de la fenêtre (logique) | `:777-778` |
| `window_event_order` | Ordre de l'événement dans la fenêtre | `:779` (et `:486-490` pour une fenêtre découpée) |
| `timeline_sort_key` | `source_window_start × 10 000 + order` | `:780` ; `src/features/eventbase/eventbase-schema.js:74-100` |
| `created_at` | Horodatage de l'appel | `:781` |
| `real_world_date` | `send_date` du dernier message de la fenêtre, normalisé ISO (repli déterministe, jamais envoyé au LLM) | `:782`, `:415-425` |
| `schema_version` | `EVENTBASE_SCHEMA_VERSION` = 1.7 | `:783` ; `src/features/eventbase/eventbase-schema.js:60` |
| `chat_uuid`, `read_started_at` | Ajoutés par le workflow au début de la lecture de la fenêtre | `src/features/eventbase/eventbase-workflow.js:911-913` |

**Texte d'embedding** : `buildEmbedText` concatène `[type] résumé`, puis `TIME`, `SCENE_TIME`, `CAUSE`, `RESULT`, `CHARS`, `INFORMED`, `LOCS`, `ITEMS`, `KEYS`, `THREADS`, `RESOLVED` (seuls les champs non vides) (`src/features/eventbase/eventbase-schema.js:385-399`). `parseEmbedText` sait relire ce texte pour le backend Standard sans métadonnées (`:416-439`).

**Insertion** (`insertEvents`) : construit les textes, puis un item par événement `{ hash, text, index, importance, keywords, metadata }` (`src/features/eventbase/eventbase-store.js:493-540`) :

- `hash = eventPointHash(event_id)` : deux djb2 empaquetés en un entier 53 bits (collision attendue vers 134 M de points) (`:1884-1896`) ; une collision dans un lot est une erreur explicite (`:542-563`) ;
- `index = source_window_end` (ou `source_window_start + 1`, ou position dans le lot) (`:526`) ;
- `metadata` contient l'événement **sans le résumé** (le résumé est dans le texte), plus `eventbase: true` et `eventbase_schema_version` (`:518-538`) ;
- `insertVectorItems` envoie les points au backend, qui les embedde (plugin/hôte ou, sous TauriTavern, WebView pour les sources WebView) ; taille de lot `insert_batch_size` (50 par défaut), sauf `transformers`, `ollama`, `llama.cpp` et `KoboldCPP` (1 item par requête) ; vLLM, pourtant marqué local, et Custom restent batchés et limités (`src/features/vector-backend/vector-api.js:487-516` ; 7.2.2, 7.8 #2) ;
- après insertion : enregistrement de la collection, épinglage Core Facts (`should_persist: true` et importance ≥ 8), invalidation des caches de recherche (`src/features/eventbase/eventbase-store.js:576-589`).

L'écriture de point est **séparée** de l'écriture de champs : un texte édité remplace le point entier ; une écriture de champ (liens StoryArc, importance, etc.) passe par `writeStoredFields`, avec un tour d'écriture par collection (`src/features/eventbase/eventbase-write-turns.js:1-71`). L'insertion d'un lot est vérifiée après coup uniquement sur Qdrant (voir 5.3.5) et l'entry `metadata` ne préserve pas le résumé : toute lecture doit le reprendre du texte (`src/features/eventbase/eventbase-memory-neighbors-core.js:52-78`).

**Historique des versions du schéma** (`src/features/eventbase/eventbase-schema.js:48-60`) : 1.4 ajoute `sub_tags` et remplace `factions` par `concepts` (les `factions` stockées avant ne sont plus lues) ; 1.5 ajoute `informed_characters` et `resolved_threads` ; 1.6 ajoute `state_basis` ; 1.7 ajoute `updates`. La version est seulement **estampillée** sur les événements et jamais comparée pour décider d'une réextraction. `evolution`, `sensory_detail` et `habit` sont des champs optionnels acceptés par le validateur sans mention de version dans ce commentaire. Test de non-stockage de `factions` : `tests/eventbase-schema.test.js:100-103`.

## 5.5 Fonctionnalités détaillées

Légende : les cellules « Traitement IA » distinguent l'appel LLM d'extraction, les éventuels appels d'embedding, et le reste déterministe. Les renvois de test sont des preuves ciblées, pas des preuves exhaustives.

| Fonctionnalité | Rôle | Déclencheur | Entrées | Traitement IA | Sorties | Réglages | Échec / limite | Réf. |
|---|---|---|---|---|---|---|---|---|
| **Vectorize — première lecture / New collection** | Lire tout ou partie du chat ouvert ou d'un fichier dans une collection | Bouton **Vectorize** ; choix **New collection** ; fichier `.jsonl` | Messages du chat/fichier, `start`, `end`, taille de fenêtre, fenêtres simultanées, preset de nettoyage | 1 appel LLM par fenêtre ; 1 embedding par événement stocké ; embed de requête si mémoire consciente | Événements, fenêtres lues, tip ; collection d'archive pour un fichier | `eventbase_window_size` (2 par défaut, UI 2–64), `eventbase_window_overlap`, `parallel_windows` (1–8), `eventbase_input_tokens`, `eventbase_context_tokens`, `eventbase_custom_prompt`, `eventbase_simple_profile_id` | Config LLM manquante, backend indisponible, chat changé, LLM en échec ; la confirmation de relecture est requise pour un branchement | `src/features/eventbase/content-vectorizer.js:392-406`, `:474-485`, `:503-525`, `:682-788` ; `src/features/eventbase/content-vectorizer-markup.js:176-186` |
| **Resume / Catch up** | Reprendre les messages non lus, sans réinitialiser | **Resume** ; choix **Catch up** | Messages non lus, journal de fenêtres | Extraction sur les seules fenêtres non lues ; mêmes appels | Fenêtres restantes ; `0` si tout est lu | Taille de fenêtre mémorisée par la collection ; `resetCaches: false` | Aucun non-lu = message d'information ; un run actif bloque | `src/features/eventbase/content-vectorizer.js:408-418`, `:438-466` ; `src/features/eventbase/eventbase-store.js:1552-1595` |
| **Start over** | Vider la collection puis relire | Choix **Start over** + confirmation rouge | Liste des événements, liens, noms masqués | Même extraction qu'une première lecture | Collection vidée puis remplie ; marqueur d'auto-sync conservé | Taille de fenêtre du dialogue | Échec de suppression = rien relu ; coût complet | `src/features/eventbase/content-vectorizer.js:527-560` ; `src/features/eventbase/eventbase-store.js:1426-1500` |
| **Read windows already read again** | Relire une plage en remplaçant ses événements | Case **Read windows already read again** + **Vectorize** ; `/vf-vectorize again=true` | Plage, grille d'origine, événements stockés | 1 appel LLM par fenêtre de la plage ; **pas de mémoire consciente** | Nouveaux événements ; anciens remplacés ou retirés ; liens StoryArc gérés par l'appelant | Taille de fenêtre mémorisée ; `read_again` | Confirmation rouge ; un échec de fenêtre conserve ses anciens événements ; tip et marqueur inchangés | `src/features/eventbase/content-vectorizer.js:383`, `:590-613` ; `src/features/eventbase/eventbase-workflow.js:397-399` ; `tests/eventbase-read-range-again.test.js:184-347` |
| **Auto-sync sur événements du chat** | Garder la collection à jour | `MESSAGE_SENT` / `RECEIVED` / `SWIPED` / `DELETED`, débouncés | Nouveaux messages stabilisés | 1 appel LLM par fenêtre non lue ; embeddings des événements | Événements, marqueurs, `vectfox:eventbase-synced` | `eventbase_autosync_window_turns` (1–20, défaut 1), `eventbase_autosync_settle_lag`, `eventbase_autosync_popup`, `autosync_show_progress_modal` | Une seule exécution à la fois ; pause sur erreur de clé/modèle/budget ; fenêtres en échec signalées une fois par chat | `src/features/eventbase/eventbase-chat-sync.js:320-456` ; `src/index.js:978-1000` |
| **Auto-sync avant réponse** | Lire le tour stabilisé avant de construire le prompt (ghosting) | Réponse en cours **et** ghosting actif | Tour commité, fenêtres non lues | Même extraction ; run chronométré ; pas de passe de re-send | Événements du tour, avant le prompt | `eventbase_autosync_window_turns` forcé à 1 tour quand Summarizer Injection est actif ; limite = Retrieval timeout | Au-delà du délai, la réponse part sans les souvenirs non lus ; un échec d'étape arrête le run | `src/features/eventbase/eventbase-reply.js:225-259` ; `src/features/eventbase/eventbase-chat-sync.js:540-574` ; `src/features/settings-panel/settings-panel.js:1463-1470` |
| **Auto-sync nouveaux chats** | Créer la première collection et l'auto-sync au premier message | Premier `MESSAGE_SENT` dans un chat sans collection propre, non branché, ≤ 4 messages ou création hôte | Messages du nouveau chat, réglages | Même extraction, à partir du message 0 (accueil inclus) | Collection créée, auto-sync ON, marqueur 0 | `eventbase_auto_sync_new_chats` (off par défaut) | Backend indisponible : nouvelles tentatives à 5 / 15 / 45 / 120 s, puis au prochain envoi ; chat de plus de 4 messages non créé si l'hôte n'a pas signalé la création | `src/features/eventbase/new-chat-auto-sync-core.js:6-26` ; `src/features/eventbase/eventbase-chat-sync.js:47`, `:286-306` |
| **Sync chat / `/vf-sync`** | Lire les non-lus après confirmation | Action **Sync chat** ; `/vf-sync` | Messages non lus, plage acceptée | Même extraction | Événements, verdict en un mot | Taille de fenêtre de la collection | Chat changé, run actif, chat tout lu, config manquante | `src/features/eventbase/content-vectorizer.js:969-1018` ; `src/features/slash-commands/slash-commands.js:134-145` |
| **`/vf-vectorize`** | Lire une plage désignée par IDs de message | Commande slash | `start`, `end`, `again` | Même extraction ; `again=true` relit/remplace | Verdict | Taille de fenêtre de la collection | IDs invalides ; chat changé | `src/features/eventbase/content-vectorizer.js:1148-1192` ; `src/features/slash-commands/slash-commands.js:143-172` |
| **Fenêtrage et grille** | Découper le chat en fenêtres stables | Tout run | Messages avec texte, ordre d'histoire ; taille, chevauchement | Aucun (déterministe) | Fenêtres `{start,end}` : accueil seul (message 0), puis fenêtres pleines ; une fin incomplète attend | Taille 2–64 dans l'UI ; auto-sync 2–40 messages, chevauchement 0 ; manuel chevauchement 0–5 dans l'UI | Pas de borne haute de taille dans `windowParamsOf` (l'UI en pose une) ; une fenêtre incomplète n'est pas lue | `src/features/eventbase/eventbase-window-grid-core.js:12-48`, `:72-80` ; `src/features/eventbase/eventbase-workflow.js:118-126` |
| **Découpage par budget de tokens** | Fractionner une fenêtre trop longue entre messages | `eventbase_input_tokens > 0` ou `eventbase_context_tokens > 0` | Taille estimée du prompt | Chaque morceau = un appel LLM ; le plafond d'événements est commun | Événements combinés avec provenance de la fenêtre logique | `eventbase_input_tokens`, `eventbase_context_tokens`, `eventbase_max_tokens` | Un message seul peut dépasser la cible ; si la limite totale est dépassée, la fenêtre échoue avant tout appel ; tous les morceaux doivent réussir | `src/features/eventbase/eventbase-extractor.js:454-498` ; `src/shared/extraction-budget.js:3-50` ; `tests/extraction-budget.test.js:5-28` |
| **Routage vers un profil secondaire** | Utiliser un modèle moins cher pour les extraits courts | Automatique | Extrait nettoyé, messages, taille de l'extrait | Appel LLM sur un autre profil, même prompt | Événements | `eventbase_simple_profile_id`, `eventbase_simple_max_chars` (1000, borné 100–8000) | Non utilisé si > 2 messages, extrait trop long, bloc de raisonnement, mots-clés de flashback/secret/trahison, bloc mémoire présent, ou profil principal déjà celui-là | `src/features/eventbase/eventbase-extractor.js:591-600` ; `src/features/settings-panel/rp-options.js:21`, `:40-42` |
| **Prompt localisé / personnalisé** | Demander au modèle les événements selon les règles | Chaque appel | Extrait, `maxCount`, mode de langue, options, mémoire | Prompt | Texte envoyé au LLM | `cjk_tokenizer_mode`, `eventbase_custom_prompt`, `eventbase_state_hints`, `eventbase_character_evolution`, `eventbase_sensory_memory` | Un prompt personnalisé doit demander lui-même les champs optionnels ; s'il omet `{{text}}`, il n'y a pas d'extrait | `src/features/eventbase/prompts-i18n.js:604-883` ; `src/features/eventbase/eventbase-schema.js:469-481` |
| **Mémoire consciente** | Montrer au modèle les événements proches pour éviter les doublons et relier les changements | `eventbase_memory_aware_extraction = true` | Événements stockés proches (≤ 6) + extrait | **Aucun appel LLM en plus** ; lectures de stockage + **embedding de requête** ; même appel d'extraction avec bloc mémoire en plus | Marqueurs `known` ; événements avec `updates` ; compteurs `memoryKnown`/`memoryLinked` | `eventbase_memory_aware_extraction` (off par défaut), `eventbase_max_search_pieces` (4) | 3 s max pour lire les voisins ; un échec partiel est signalé et la fenêtre continue sans / avec le reste ; jamais en relecture de plage | `src/features/eventbase/eventbase-memory-neighbors.js:20-123` ; `src/features/eventbase/eventbase-memory-neighbors-core.js:34`, `:81-137` ; `src/features/eventbase/eventbase-workflow.js:397-399`, `:771-798` |
| **Validation / normalisation** | Sécuriser la sortie LLM | Chaque événement reçu | Objets JSON du modèle | Déterministe | Événements typés, erreurs/avertissements | Aucun réglage direct | Rejette seulement un objet non valide, mais échoue la fenêtre si aucun candidat n'est valide | `src/features/eventbase/eventbase-schema.js:274-373` ; `src/features/eventbase/eventbase-extractor.js:700-761` |
| **Filtre d'importance et plafond** | Limiter le bruit et le volume | Après validation | Importance, liste valide | Déterministe | Événements retenus | `eventbase_min_importance_store` (3), `eventbase_max_events_per_window` (3, UI 1–10) | Les événements sous le seuil sont jetés avant stockage ; un cap atteint peut perdre des détails ; un événement sans importance vaut 5 et n'est donc pas filtré par défaut | `src/features/eventbase/eventbase-workflow.js:380`, `:915-919` ; `src/features/eventbase/eventbase-extractor.js:752-761` ; `src/features/settings-panel/chathistory-page-markup.js:27-33` |
| **Embedding et insertion** | Écrire les événements dans la base vectorielle | Lot à insérer | Textes dérivés, métadonnées | Embedding du texte de chaque événement par le fournisseur d'embedding (plugin/hôte ou, sous TauriTavern, WebView via le transport intégré ; `transformers` côté hôte) | Points vectoriels, collection enregistrée, Core Facts épinglés | `embedding_provider`, `embedding_connection_profile_id`, `vector_backend`, `insert_batch_size` (50), limites de débit d'embedding | Collision de hash = erreur ; le tour EventBase tente l'insertion jusqu'à 3 fois (5 s/10 s) et `insertVectorItems` retente jusqu'à 4 fois avec hedge, dans un budget partagé ; perte silencieuse détectée sur Qdrant ; une nouvelle installation sans profil d'embedding n'embedde rien | `src/features/eventbase/eventbase-store.js:489-589` ; `src/features/vector-backend/vector-api.js:487-516` ; `src/index.js:153-183` |
| **Remplacement des événements d'une fenêtre** | Une fenêtre relue remplace ses anciens événements | Relecture, message modifié, journal perdu, relecture de plage | Événements stockés, nouveaux événements, hashes de messages | Déterministe (appariement par fenêtre, type, noms, ordre, résumé) | Anciens points supprimés ; liens StoryArc/`updates` réorientés ou retirés ; épingles déplacées | Aucun réglage propre | Si la lecture de la collection échoue, les deux versions restent ; un nouvel événement sans correspondance ne reçoit pas les liens d'un ancien | `src/features/eventbase/eventbase-window-replacement-core.js:89-115`, `:221-281` ; `src/features/eventbase/eventbase-store.js:630-728` ; `tests/eventbase-window-replacement-core.test.js:74-116`, `:275-290` |
| **Purge des messages supprimés en fin de chat** | Retirer les événements dont la fenêtre dépasse la nouvelle fin | Suppression de message ; auto-sync suivant ; avant une recherche de réponse | Instantané du chat au moment de la suppression, événements stockés | Déterministe | Événements retirés, liens/épingles nettoyés, tip et marqueur reculés | Aucun ; toujours active si VectFox est activé | Refus si suppression au milieu ou résumé ; refus persistant, utilisateur averti | `src/features/eventbase/eventbase-chat-sync.js:204-275` ; `src/features/eventbase/eventbase-deleted-messages-core.js:1-40` ; `src/features/eventbase/eventbase-store.js:842-970` |
| **Reprise, couverture et fenêtres en échec** | Retrouver et relire ce qui a échoué | **Check coverage**, **Retry failed windows**, Resume, Sync chat | Journal des fenêtres, événements, messages actuels | Ré-extraction des seules fenêtres concernées | Fenêtres en échec listées, passages lus sans mémoire, compteurs lus/total | `eventbase_timeout_split_limit` (0, max 10), `eventbase_adaptive_timeout_cap_ms` | Les fenêtres dont les messages ont changé sont ignorées ; les anciennes fenêtres en échec sans ordre d'origine peuvent exiger une relecture de plage | `src/features/eventbase/extraction-coverage.js:24-74` ; `src/features/eventbase/recovery-windows.js:1-27` ; `src/features/eventbase/content-vectorizer.js:824-860` |
| **Stop / interruption** | Arrêter un run sans perdre ce qui est déjà stocké | Bouton **Stop** ; annulation du run avant réponse | Signal d'annulation | Aucun nouvel appel ; les appels en cours sont annulés | Événements déjà insérés conservés ; fenêtres non acquises non marquées | Aucun | Une insertion déjà acceptée termine en run chronométré ; sous Stop utilisateur elle peut être annulée ; les fenêtres déjà marquées ne sont pas relues | `src/features/eventbase/eventbase-workflow.js:321-329`, `:1224-1244`, `:1383-1388` ; `tests/eventbase-ingestion-stop.test.js:150-320` |
| **Estimate full read (aperçu)** | Estimer fenêtres, appels, tokens et coût sans rien écrire | Bouton **Estimate full read** | Messages, plage, taille de fenêtre, prix manuels | Compte les prompts avec le tokenizer de l'hôte ou une estimation ; **aucun appel LLM** | Lignes de texte : fenêtres, appels, input/output, coût, avertissements | `eventbase_input_tokens`, `eventbase_context_tokens`, `eventbase_max_tokens`, `eventbase_simple_profile_id`, `eventbase_timeout_split_limit`, prix USD/M | N'inclut ni embeddings, ni retries, ni liens StoryArc, ni remises ; tarifs personnalisés absents = coût inconnu ; avec profil secondaire, les tarifs du modèle principal sont utilisés et un avertissement le dit | `src/features/eventbase/extraction-preview.js:15-56` ; `src/features/eventbase/content-vectorizer.js:1205-1242` ; `tests/extraction-preview.test.js:29-54` |
| **Évolution, state hints, sensory memory** | Demander au modèle des traits observables et des états | Chaque extraction, selon réglages | Extrait | Le LLM remplit `state_basis`, `evolution`, `sensory_detail`, `habit` ; le code valide | Champs optionnels sur l'événement ; calcul des indices à la récupération | `eventbase_state_hints`, `eventbase_character_evolution`, `eventbase_sensory_memory` ; `eventbase_memory_tiers` et `eventbase_consolidate_memories` sont des options de récupération | Un événement privé (`informed_characters`) ou non observé n'obtient pas d'évolution/détail sensoriel ; les anciennes extractions ne sont pas recalculées | `src/features/eventbase/eventbase-schema.js:314-371` ; `src/shared/character-evolution.js:13-44` ; `src/features/eventbase/memory-tiers.js:26-57` ; `src/features/diagnostics/rp-review.js:57-75` |

### 5.5.1 Mémoire consciente : dans le détail

**Ce qui est montré.** Le code lit deux familles d'événements stockés, toujours de **fenêtres antérieures** (`source_window_start < windowStart`) :

- **3 événements récents au plus**, pris dans les 2 dernières fenêtres stockées avant la fenêtre courante, triés par `timeline_sort_key` (`MEMORY_NEIGHBOR_LIMITS`, `selectNeighbors`) ;
- **3 événements similaires au plus**, par recherche sémantique des messages de la fenêtre, par rang, en excluant les précédents (`src/features/eventbase/eventbase-memory-neighbors-core.js:34`, `:81-113`).

La lecture récente interroge la liste des points par plage de `source_window_end` (1 à 2 requêtes `chunks/list`, `scrollLimit: 500`) ; la lecture similaire découpe le texte de la fenêtre en morceaux (`searchPiecesWithinCap`, au plus `eventbase_max_search_pieces` = 4 par défaut), puis pour chaque morceau appelle `searchEventCollection` : **un appel d'embedding de requête et une recherche** par morceau (`src/features/eventbase/eventbase-memory-neighbors.js:31-66` ; `src/features/eventbase/eventbase-retrieval.js:432-440` ; `src/features/vector-backend/vector-api.js:889-913`). Les morceaux sont cherchés en parallèle et fusionnés par rang (`src/features/eventbase/eventbase-memory-neighbors.js:52-65`). Les deux lectures ont 3 s maximum ; une partie qui échoue ou dépasse ce délai est nommée dans `problems` et la fenêtre continue avec ce qui a été lu (`:20`, `:91-129`). Dans un run avant réponse, un échec partiel fait échouer l'étape mais le run continue (`src/features/eventbase/eventbase-workflow.js:771-798`).

**Ce qui est ajouté au prompt.** Un bloc `MEMORY — events already stored, for comparison only…` (traduit selon le mode de prompt), une ligne par voisin avec `M<n>`, type, date, personnages, résumé et résultat, puis les trois règles : ne pas réécrire ce qui est déjà connu (`known`), écrire l'événement modifié avec `updates`, sinon écrire normalement. Le bloc est placé avant l'en-tête `EXCERPT` (`src/features/eventbase/eventbase-extractor.js:500-519`, `:569-579` ; `src/features/eventbase/eventbase-memory-neighbors-core.js:116-137`).

**Coût exact — les lignes qui comptent.** Pour chaque fenêtre où la mémoire consciente s'applique :

| Poste | Nombre | Réf. |
|---|---|---|
| Appels LLM d'extraction | **inchangés** (1 par fenêtre, ou 1 par morceau si découpage) | `src/features/eventbase/eventbase-workflow.js:857-877`, `:454-491` |
| Lectures de plage récentes | 1 à 2 requêtes `chunks/list` (aucun embedding) | `src/features/eventbase/eventbase-memory-neighbors.js:31-50` ; `src/features/eventbase/eventbase-window-range-read.js:25-52` |
| Embeddings de requête « similaire » | **au moins 1 dès que l'extrait donne des morceaux**, au plus `eventbase_max_search_pieces` (4 par défaut) par fenêtre ; 0 si le texte nettoyé est vide ; chaque morceau est embedé séparément ; le cache d'embeddings peut partager des textes identiques ; un échec transitoire est retenté une fois à +1 s | `src/features/eventbase/eventbase-memory-neighbors.js:52-66` ; `src/features/eventbase/eventbase-retrieval.js:432-440` ; `src/features/vector-backend/vector-api.js:758-798`, `:889-913` |
| Recherches vectorielles « similaire » | 1 par morceau (maximum 4) | `src/features/eventbase/eventbase-memory-neighbors.js:53` |
| Tokens d'entrée en plus | taille du bloc mémoire, **sans plafond code** ; le README parle de « quelques centaines de tokens » (`README.md:562`), mais `formatMemoryBlock` ne borne ni le nombre de phrases du résumé ni le total ; un résumé peut être long | `src/features/eventbase/eventbase-memory-neighbors-core.js:116-137` ; `src/features/eventbase/eventbase-schema.js:302-306` |
| Délai | jusqu'à 3 s pour les deux lectures | `src/features/eventbase/eventbase-memory-neighbors.js:20`, `:91-103` |

**Conclusion de statut.** « Aucun appel modèle en plus » est **vrai** si « modèle » désigne le **LLM d'extraction** ; c'est un **écart** si le lecteur comprend « aucun appel payant ». La mémoire consciente crée des appels d'embedding (au moins un par fenêtre), des recherches et des lectures, et augmente les tokens d'entrée du prompt d'extraction. Le README est en revanche exact sur le fait que le lien `updates` est stocké et relu plus tard (`README.md:562`) et sur le fait que la relecture de plage s'en passe (`README.md:562` ; code `src/features/eventbase/eventbase-workflow.js:397-399`).

### 5.5.2 Occultations et supersession (`updates`, remplacement)

La **supersession** a deux mécanismes distincts, à ne pas confondre :

1. **Remplacement d'une fenêtre relue** : chaque événement stocké porte ses bornes de fenêtre et les hashes de ses messages. Lorsqu'une fenêtre est réextraite (message modifié, journal perdu, relecture explicite), les anciens événements de cette même fenêtre (même début, même fin, au moins un message partagé, écrits avant le nouvel appel) sont supprimés après insertion des nouveaux ; un événement d'une fenêtre relue sans événement est aussi retiré en relecture de plage (`src/features/eventbase/eventbase-window-replacement-core.js:41-115` ; `src/features/eventbase/eventbase-workflow.js:945-947`, `:1099-1103`). Les liens StoryArc et `updates` qui pointaient vers un événement supprimé sont déplacés vers l'événement « correspondant » de la nouvelle extraction (même ordre dans la fenêtre si type/cast ne se contredisent pas, sinon meilleur recouvrement de personnages/lieux/objets/concepts, puis type/résumé/ordre/messages), ou retirés s'il n'y a pas de correspondant (`src/features/eventbase/eventbase-window-replacement-core.js:117-239`, `:241-281`).
2. **Lien `updates` d'un nouvel événement vers un événement plus ancien** : uniquement en mémoire consciente, via la réponse `"updates": "M<n>"` convertie en `event_id` (voir 5.4.4). Le lien est stocké dans l'événement (schéma 1.7). Sa **lecture** — tirage du remplaçant, marque `superseded_by`, chaînes limitées à 6 événements et 8 remplaçants — est du ressort de la récupération (`src/features/eventbase/eventbase-updates-core.js:20-23`, `:65-70`, `:226-381`) et donc de la section 6.

Le remplacement répare aussi les épingles Core Facts (`movePinsOffReplacedEvents`) et les liens (`src/features/eventbase/eventbase-store.js:595-615`, `:686-728`). La purge des messages supprimés en fin de chat utilise les mêmes mécanismes de retrait des liens et des épingles (`src/features/eventbase/eventbase-store.js:842-970`).

**Statut / nuance README** : le README affirme que `updates` est « écrit par l'extraction consciente de la mémoire » (`README.md:73`, `:82`). C'est vrai comme **origine** du lien, mais le code le **réécrit ou l'efface** aussi lors du remplacement d'une fenêtre (`src/features/eventbase/eventbase-store.js:703-721` ; `src/features/eventbase/eventbase-window-replacement-core.js:271-281`) et probablement lors des écritures de champs de l'interface. La formulation stricte est donc à nuancer.

### 5.5.3 Profils mémoire par personnage et par livre — hors extraction

- Les profils (`eventbase_memory_profiles`) sont lus dans `prepareReplyMemory`, avant la récupération, pour produire une copie temporaire des réglages de **récupération** (`applyMemoryProfile`) (`src/index.js:586-591` ; `src/shared/memory-profiles.js:23-39`).
- Le champ `memoryFields` ne contient que des préférences de rappel : nombre d'événements par réponse, importance minimale, profil de contexte, budget de scène, partage entre blocs, state hints, presence hints, threads, date, citations exactes, compression StoryArc (`src/shared/memory-profiles.js:2-13`). **Aucun réglage d'extraction, de fournisseur, de collection ou de fenêtre n'y figure.** Le README l'affirme aussi (`README.md:574`).
- Il n'y a donc aucun effet des profils sur le prompt d'extraction, sur le choix du modèle d'extraction ou sur ce qui est stocké. C'est **Confirmé**.
- Le réglage `eventbase_simple_profile_id` (« Short extraction profile ») est un **autre** profil : c'est un routage d'extraction pour les extraits courts, pas un profil mémoire (`src/features/eventbase/eventbase-extractor.js:594-600` ; `src/features/settings-panel/rp-options.js:40-42`).

### 5.5.4 Suivi RP / relations / « humains »

- Le schéma ne contient pas de champ de relation typé. Les seuls champs sociaux sont `characters`, `informed_characters`, `state_basis`, `evolution`, `open_threads`, `resolved_threads` (`src/features/eventbase/eventbase-schema.js:341-365`). `relationship_change` est un type d'événement (`:33`), pas une structure de relation.
- Les vues « Review story » (évolution des personnages, relations connues, qui sait quoi, chronologie, fils) sont calculées à la lecture à partir des événements vérifiés de la branche active, avec des index en mémoire (`EvolutionHistory`, `StateIndex`, `socialReport`, `characterLedger`) (`src/features/diagnostics/rp-review.js:40-56` ; `src/shared/character-evolution.js:46-112` ; `src/features/eventbase/eventbase-state-core.js:68-109`). Elles ne sont pas stockées comme un état persistant.
- L'option d'écriture `eventbase_character_evolution` ne modifie pas les fiches de personnages ; elle ajoute un champ `evolution` aux nouveaux événements et un rappel aux souvenirs récupérés. Les événements privés, les croyances et les rapports sont exclus des évolutions durables (`src/shared/character-evolution.js:13-44` ; `README.md:587-591`).
- Conclusion : le suivi « humains/personnages » existe comme **traçabilité d'événements** et comme **calculs de lecture**, pas comme registre d'extraction. Aucun suivi de type « humans » distinct n'a été trouvé dans les modules d'extraction.

## 5.6 Réglages et valeurs par défaut

### 5.6.1 Modèle et appel d'extraction

| Réglage (clé) | Libellé / usage | Défaut | Remarque | Réf. |
|---|---|---|---|---|
| `enabled` | Interrupteur maître VectFox | `true` | Sans lui, aucun auto-sync ; les outils manuels restent utilisables | `src/index.js:143` |
| `chat_provider` | Fournisseur du modèle EventBase | `connection_profile` | `openrouter` et `vllm` encore acceptés | `src/index.js:248` |
| `chat_connection_profile_id` | Profil de connexion | `""` | Vérifié par le profil | `src/index.js:250` |
| `chat_model` | Modèle du modèle EventBase | `""` | Obligatoire pour OpenRouter/vLLM | `src/index.js:255` |
| `chat_vllm_url` | URL vLLM | `""` | Obligatoire pour vLLM | `src/index.js:256` |
| `eventbase_temperature` | Température | `0.2` | Envoyée si `should_send_temperature !== false` | `src/index.js:329` ; `src/features/llm-provider/llm-provider-call.js:320-336` |
| `eventbase_max_tokens` | Sortie maximale par appel | `2048` | Le code retombe à **4096** si la valeur est absente ou 0 ; le budget d'extraction retombe aussi à 4096 | `src/index.js:330` ; `src/features/eventbase/eventbase-extractor.js:66`, `:234` ; `src/shared/extraction-budget.js:5` |
| `eventbase_timeout_ms` | Délai fixe par appel | `60000` | — | `src/index.js:333` |
| `eventbase_adaptive_timeout_cap_ms` | Plafond du délai adaptatif | `0` | Actif seulement si plafond > délai fixe ; plafond dur 300 000 ms | `src/index.js:334` ; `src/shared/extraction-timeout.js:5-12` |
| `eventbase_timeout_split_limit` | Fenêtres expirées fractionnables par run | `0` | UI 0–10 ; code borne à 10 | `src/index.js:335` ; `src/features/eventbase/eventbase-workflow.js:742` |
| `eventbase_input_tokens` | Cible d'entrée par appel | `0` | Active le découpage par tokens | `src/index.js:331` ; `src/features/eventbase/eventbase-extractor.js:456` |
| `eventbase_context_tokens` | Contexte total d'extraction forcé | `0` | Si 0, catalogue du modèle si disponible | `src/index.js:332` ; `src/shared/extraction-budget.js:3-9` |
| `eventbase_simple_profile_id` | Profil secondaire pour extraits courts | `""` | Désactivé si vide | `src/index.js:416` |
| `eventbase_simple_max_chars` | Limite d'extrait pour le profil secondaire | `1000` | Code : borne 100–8000 | `src/index.js:417` ; `src/features/eventbase/eventbase-extractor.js:596` |

### 5.6.2 Fenêtrage, stockage et options d'extraction

| Réglage | Libellé / usage | Défaut | Remarque | Réf. |
|---|---|---|---|---|
| `eventbase_window_size` | Taille de fenêtre manuelle | `2` | UI 2–64 ; `windowParamsOf` ne borne que le minimum (2) ; repli code 6 si absent | `src/index.js:339` ; `src/features/eventbase/content-vectorizer-markup.js:183` ; `src/features/eventbase/eventbase-workflow.js:118-126` |
| `eventbase_window_overlap` | Chevauchement manuel | `0` | UI 0–5 ; code borne à `windowSize−1` ; l'auto-sync impose 0 | `src/index.js:340` ; `src/features/eventbase/eventbase-chat-sync.js:413-414` |
| `eventbase_autosync_window_turns` | Fenêtre d'auto-sync | `1` tour = 2 messages | UI 1–20 ; code borne 1–20 ; forcé à 1 tour quand Summarizer Injection est actif | `src/index.js:345` ; `src/features/eventbase/eventbase-workflow.js:76-79` ; `src/features/settings-panel/settings-panel.js:1463-1470` |
| `eventbase_autosync_settle_lag` | Retenir le dernier tour instable | `true` | `false` seul désactive | `src/index.js:354` ; `src/features/eventbase/eventbase-workflow.js:102-108` |
| `eventbase_min_importance_store` | Importance minimale de stockage | `3` | `0` ou absent → 1 dans le code | `src/index.js:385` ; `src/features/eventbase/eventbase-workflow.js:380` |
| `eventbase_max_events_per_window` | Plafond d'événements par fenêtre | `3` | UI 1–10 ; pas de borne dans le code | `src/index.js:386` ; `src/features/eventbase/eventbase-extractor.js:484` |
| `eventbase_custom_prompt` | Prompt d'extraction personnalisé | `""` | Vide = prompt intégré | `src/index.js:442` |
| `eventbase_autosync_popup` | Toast d'auto-sync | `true` | Supprimé pour `MESSAGE_SENT` et avant-réponse | `src/index.js:421` ; `src/features/eventbase/eventbase-chat-sync.js:44` |
| `autosync_show_progress_modal` | Panneau de progression auto-sync | `false` | Vectorize Content l'affiche toujours | `src/index.js:422` ; `src/features/eventbase/eventbase-workflow.js:571` |
| `eventbase_disable_pipeline` | Attendre chaque lot | `false` | Seul `true` passe en séquentiel | `src/index.js:440` ; `src/features/eventbase/eventbase-workflow.js:388-396` |
| `eventbase_auto_sync_new_chats` | Auto-sync des nouveaux chats | `false` | Voir 5.2.2 | `src/index.js:420` |
| `eventbase_state_hints` | Character state hints | `true` | Prompt + indices de récupération | `src/index.js:403` |
| `eventbase_character_evolution` | Character evolution | `true` | — | `src/index.js:404` |
| `eventbase_sensory_memory` | Sensory memory | `false` | — | `src/index.js:410` |
| `eventbase_memory_aware_extraction` | Show stored events to the extractor | `false` | Voir 5.5.1 | `src/index.js:405` |
| `eventbase_core_facts_max` | Plafond d'événements épinglés injectés | `0` (off) | L'auto-épinglage, lui, est indépendant de ce plafond | `src/index.js:389` ; `src/features/collections/eventbase-pins.js:24`, `:99-103` |
| `embedding_provider` | Fournisseur d'embedding | `custom` | Une nouvelle installation n'a pas de profil d'embedding : rien n'est embeddé tant qu'il n'est pas choisi | `src/index.js:153-154` |
| `vector_backend` | Backend vectoriel | `qdrant` | Seul Qdrant a la vérification de perte silencieuse | `src/index.js:155` ; `src/features/eventbase/eventbase-workflow.js:1424` |
| `insert_batch_size` | Textes par requête d'insertion | `50` | 1 par requête pour `transformers`, `ollama`, `llama.cpp`, `KoboldCPP` ; vLLM (pourtant `local: true`) et Custom restent batchés et limités | `src/index.js:183` ; `src/features/vector-backend/vector-api.js:501-511` |
| `generation_rate_limit_calls` / `_interval` | Limite de débit des appels EventBase/Agent Mode | `60` / `60 s` | Via la file de la connexion | `src/index.js:179-180` |

### 5.6.3 Options de récupération voisines (hors extraction)

Les options `eventbase_memory_tiers`, `eventbase_consolidate_memories`, `eventbase_state_hints`, `eventbase_presence_hints`, `eventbase_version_labels`, `eventbase_thread_recall`, `eventbase_date_recall`, `eventbase_exact_quotes`, etc. sont des réglages de **lecture/injection** ; elles ne changent pas ce que l'extraction écrit. `eventbase_memory_tiers` et `eventbase_consolidate_memories` sont actifs par défaut (`src/index.js:408-409`), `eventbase_sensory_memory` ne l'est pas (`:410`). La migration `rp_continuity_defaults_v1` a activé par défaut, pour les anciennes installations non modifiées, les groupes contexte/budget, threads/date, state hints/évolution et tiers/consolidation (`src/index.js:838-851`).

Les **profils mémoire par personnage/livre** (`eventbase_memory_profiles`, `[]` par défaut) ne touchent que la récupération (voir 5.5.3).

### 5.6.4 Ce que règle la page AutoSync (extraction)

- **Auto-sync this chat** : activé par collection ; l'activation passe par le calcul du retard et du marqueur (`src/features/settings-panel/settings-panel.js:547-592`).
- **Auto-sync new chats** : off par défaut (`README.md:676` ; `src/index.js:420`).
- **Auto-sync window** : 1 tour par défaut, 1–20 (`src/index.js:345`).
- **Toast on extraction** : on par défaut (`src/index.js:421`).
- **Progress window** : off par défaut (`src/index.js:422`).

## 5.7 Limites, écarts avec le README et points non vérifiés

### 5.7.1 Écarts et nuances vérifiés dans le code

| # | Sujet | README | Code | Statut | Réf. |
|---|---|---|---|---|---|
| 1 | Coût de la mémoire consciente | « Aucun appel modèle en plus : une lecture de la base et quelques centaines de tokens par fenêtre » | Aucun appel **LLM** en plus, mais lectures de plage, **au moins un embedding de requête** par fenêtre non vide (jusqu'à 4 avec `eventbase_max_search_pieces`), recherches, et bloc mémoire **sans plafond de taille code** | **Écart** sur « aucun appel modèle en plus » compris comme « aucun appel payant » ; **Confirmé** pour le LLM d'extraction | `README.md:562` ; `src/features/eventbase/eventbase-memory-neighbors.js:31-66` ; `src/features/vector-backend/vector-api.js:889-913` ; `src/features/eventbase/eventbase-memory-neighbors-core.js:34`, `:116-137` |
| 2 | Déclenchement de `state_basis` | « Character state hints … Le prompt intégré distingue aussi les croyances et les propos rapportés » | Le prompt demande `state_basis` dès que `state_hints` **ou** `character_evolution` **ou** `sensory_memory` est actif ; `character_evolution` est ON par défaut | **À nuancer** | `README.md:561` ; `src/features/eventbase/eventbase-extractor.js:570-579` ; `src/features/eventbase/eventbase-schema.js:469-475` ; `src/features/eventbase/prompts-i18n.js:876-883` |
| 3 | Profils mémoire par personnage/livre | « Ces préférences modifient la préparation des réponses et ne changent ni la collection ni le modèle d'extraction » | Exact : liste blanche de champs de récupération ; aucune clé d'extraction | **Confirmé** (important à rappeler) | `README.md:574` ; `src/shared/memory-profiles.js:2-39` ; `src/index.js:586-591` |
| 4 | Valeur de repli de la sortie maximale | « Max output tokens — défaut 2048 » | Le réglage vaut bien 2048 par défaut, mais si la clé manque ou vaut 0, l'extracteur et le budget utilisent **4096** | **À nuancer** (piège de migration ou d'import) | `README.md:520` ; `src/index.js:330` ; `src/features/eventbase/eventbase-extractor.js:66`, `:234` ; `src/shared/extraction-budget.js:5` |
| 5 | Qui écrit `updates` | « seule l'extraction consciente de la mémoire écrit » `updates` | L'extraction consciente l'écrit à l'origine ; le remplacement d'une fenêtre et la purge **réécrivent ou effacent** aussi les liens `updates` existants | **À nuancer** | `README.md:73`, `:82` ; `src/features/eventbase/eventbase-store.js:696-727` ; `src/features/eventbase/eventbase-window-replacement-core.js:271-281` |
| 6 | Prompt personnalisé et champs optionnels | « Un prompt personnalisé doit demander lui-même ces champs facultatifs » | Exact pour `state_basis`/`evolution`/`sensory_detail`/`habit` ; mais le bloc `known`/`updates` de la mémoire consciente est injecté même dans un prompt personnalisé ; et un prompt sans `{{text}}` n'envoie pas l'extrait | **À nuancer** | `README.md:92` ; `src/features/eventbase/eventbase-extractor.js:511-519`, `:569-579` ; `src/features/eventbase/eventbase-schema.js:469-481` |
| 7 | Taille de fenêtre | « De 2 à 64 messages » | L'UI borne 2–64 ; `windowParamsOf` ne borne que le minimum ; l'auto-sync est borné 1–20 tours = 2–40 messages | **Confirmé** (UI) / **À nuancer** (robustesse du réglage) | `README.md:916` ; `src/features/eventbase/content-vectorizer-markup.js:183` ; `src/features/eventbase/eventbase-workflow.js:76-79`, `:118-126` |
| 8 | « requêtes doublées si elles se bloquent » | Dans la description de la vectorisation | Le **hedge** (`vector_hedge_after_ms`, 15 s) concerne les insertions d'embedding ; aucun hedge n'existe sur les appels LLM d'extraction | **À nuancer** | `README.md:942` ; `src/features/vector-backend/vector-api.js:520-530` ; `src/features/eventbase/eventbase-extractor.js:233-265` |
| 9 | `eventbase_min_importance_store` = 0 | Non documenté | Le code remplace 0 par 1 (repli logique sur 1) | Précision | `src/features/eventbase/eventbase-workflow.js:380` |
| 10 | Auto-sync et ouverture d'un chat | La page indique l'état « à jour / en retard » | `CHAT_CHANGED` ne planifie pas d'auto-sync ; la reprise est manuelle (Sync chat, Resume) ou attend un événement de chat | **Confirmé** (absence de déclencheur) | `src/index.js:978-1000` ; `src/features/eventbase/eventbase-chat-sync.js:320-393` |
| 11 | Coût de relecture d'une plage | Le README explique que la relecture remplace les événements | Le code désactive la mémoire consciente, ne change ni le tip ni le marqueur, et laisse StoryArc à l'appelant | **Confirmé** ; « la relecture d'une plage s'en passe » est exact | `README.md:562`, `:920` ; `src/features/eventbase/eventbase-workflow.js:397-399` ; tests `tests/eventbase-read-range-again.test.js:312-347` |
| 12 | Évolution et fiches de personnage | « Character evolution » : suivre les tournants sans réécrire les fiches (libellé de l'UI) | Aucun code d'écriture de fiche ; seuls champs d'événement + calculs de lecture | **Confirmé** | `README.md:587` ; `src/features/settings-panel/chathistory-page-markup.js:117` ; `src/shared/character-evolution.js:13-44` ; `src/features/diagnostics/rp-review.js:40-56` |

### 5.7.2 Limites techniques et risques

1. **La qualité de l'extraction dépend du modèle et du prompt, sans schéma JSON imposé.** Le format est demandé par le prompt et rattrapé par un parseur heuristique (`src/features/eventbase/eventbase-extractor.js:636-657` ; `src/features/llm-provider/llm-provider-call.js:997-1112`). Un modèle qui écrit beaucoup de prose ou du raisonnement peut faire échouer des fenêtres (relues) ou produire des événements de moindre qualité. Le code tolère la prose et les clôtures de code, mais la validation s'arrête sur un format non reconnu.
2. **Plafond d'événements et importance = perte de détail assumée.** Le plafond par défaut de 3 et le seuil de stockage de 3 peuvent perdre des détails d'une scène dense ; le README le concède (`README.md:518`, `:937`) et le code le confirme (`src/features/eventbase/eventbase-extractor.js:752-761` ; `src/features/eventbase/eventbase-workflow.js:915-919`). Un résumé est demandé en 2–8 phrases mais **aucune borne** n'est imposée ; un résumé très long gonfle le stockage et la mémoire consciente (bloc non plafonné).
3. **Le raisonnement est tronqué à 600 points de code** pour l'extraction. Il peut contenir des informations de date/lieu au-delà ; elles sont perdues (`src/features/eventbase/eventbase-extractor.js:60`, `:546`). Le raisonnement **tronqué** (≤ 600 points de code, longueur d'origine mentionnée) est en revanche journalisé en clair en trace (`:547-550`) ; le bloc complet ne l'est pas, mais ce contenu tronqué peut déjà exposer du contenu privé dans les logs.
4. **La détection de langue est heuristique.** Elle repose sur une part de lettres CJK (`cjkShareOf`, seuil 0.15) et sur les 200 derniers messages ; un changement de langue ou un texte mixte peut produire un prompt dans la mauvaise variante (`src/features/eventbase/prompts-i18n.js:34-63` ; `src/features/eventbase/story-language.js:9-29`). Le contrôle post-réponse est seulement un avertissement et ne couvre pas `keywords` (`src/features/eventbase/eventbase-extractor.js:198-202`, `:721-731`).
5. **Mémoire consciente : coût et biais.** Les voisins récents et similaires peuvent orienter le modèle ; la lecture « similaire » embede le texte de la fenêtre et ajoute des appels. Le délai de 3 s peut faire sauter des voisins (`src/features/eventbase/eventbase-memory-neighbors.js:20`, `:91-129`). Le code ne montre que des fenêtres **antérieures** (`selectNeighbors`, `:83-85`), ce qui évite d'influencer une première lecture par le futur, mais la similarité peut privilégier des souvenirs très proches et créer un biais de confirmation.
6. **Fenêtre « lue » si tous ses messages sont couverts par une autre fenêtre.** `isWindowAlreadyExtracted` considère une fenêtre lue dès que tous ses messages sont lus, quelle que soit la taille de fenêtre, sauf pour un échec chevauchant `ov:` exact (`src/features/eventbase/eventbase-store.js:1552-1574`). C'est ce qui permet la reprise après changement de taille, mais cela peut aussi laisser une transition non relue ; d'où le suivi spécifique des échecs avec chevauchement (`ov:`) et `matchRecoveryWindows` (`src/features/eventbase/eventbase-workflow.js:491-518` ; `src/features/eventbase/recovery-windows.js:1-27`). Le README le signale (`README.md:664-668`).
7. **Auto-sync : fenêtre fixe et chevauchement nul.** L'auto-sync lit par tours de taille fixe, sans chevauchement, ce qui peut couper un événement à cheval entre deux fenêtres (`src/features/eventbase/eventbase-chat-sync.js:412-414`). Le chevauchement n'est disponible que pour le manuel, et l'UI le limite à 5 (`src/features/eventbase/content-vectorizer-markup.js:184`). L'auto-sync avant réponse annule les re-sends, ce qui laisse la fenêtre au run suivant.
8. **Un run avant réponse peut expirer.** Le run chronométré ne peut pas dépasser le Retrieval timeout ; les appels LLM lents ou un backend d'embedding lent laissent le tour non lu jusqu'à l'auto-sync suivant, et la réponse part sans ghosting du tour (`src/features/eventbase/eventbase-chat-sync.js:540-574`). Le README décrit ce comportement (`README.md:714-716`).
9. **Le budget de tokens ne fusionne pas les petites fenêtres.** `planPromptParts` ne fait que découper ; augmenter la cible d'entrée ne réduit pas le nombre de fenêtres (README `README.md:936`). Le manuel et l'auto-sync restent soumis à la grille de messages.
10. **Risque d'injection de prompt.** Le contenu du chat et les résumés stockés (bloc mémoire) sont insérés dans le prompt sans échappement ; le modèle peut être influencé par du texte malveillant. Aucun filtrage de prompt injection n'est présent dans le chemin d'extraction (`src/features/eventbase/eventbase-extractor.js:532-552`, `:569-579`). C'est une limite générale de sécurité à traiter en section 9.
11. **Confidentialité des envois.** Chaque fenêtre (avec les blocs de raisonnement jusqu'à 600 points de code) et le bloc mémoire sont envoyés au fournisseur LLM ; les événements et les requêtes de similarité sont envoyés au fournisseur d'embedding. Ce sont des données de roleplay privées (`src/features/eventbase/eventbase-extractor.js:532-552` ; `src/features/eventbase/eventbase-memory-neighbors.js:45-53`). Voir la section sécurité.
12. **Pas de « humans tracking » ni de graphe relationnel.** Le suivi des personnages est dérivé, non structuré indépendamment ; une question nécessitant un état relationnel fin ne trouvera que les champs d'événement (`src/features/eventbase/eventbase-schema.js:341-365`).
13. **Tests.** Les tests ciblés couvrent les règles, la validation, la mémoire consciente, le remplacement, la reprise et les prompts. Aucun test d'intégration réel avec un fournisseur LLM, un backend Qdrant/Standard et un chat long n'est rejoué dans cet audit ; les affirmations sur la qualité des sorties restent **non vérifiées**.

### 5.7.3 Points non vérifiés

- La qualité réelle des événements extraits (rappel, précision, pertinence des `updates`) avec un modèle et un chat réels : **non vérifié** (le README cite des micro-A/B Recall Lab, mais ils n'ont pas été rejoués ici).
- Le comportement exact du débounce de l'hôte (`debounce_timeout.relaxed`) : la valeur et la politique de coalescence viennent de SillyTavern, non du dépôt (`src/sillytavern/extension-runtime.js:5`) : **non vérifié**.
- Les formats `send_date`, les événements `CHAT_CREATED` selon la version de l'hôte et le comportement de `getContext().chat` en groupe : dépendants de l'hôte, **non vérifiés**.
- La prise en charge réelle des noms de modèles et des paramètres de raisonnement par chaque fournisseur : **non vérifié**.

## 5.8 Références de code et vérifications

### 5.8.1 Fichiers clés

| Fichier | Rôle | Plages clés |
|---|---|---|
| `src/index.js` | Câblage des événements de chat, du déclencheur débouncé, de l'intercepteur de génération, des défauts et des écouteurs de fin de run | `:107-129`, `:145-183`, `:248-256`, `:322-422`, `:560-591`, `:978-1012` |
| `src/features/eventbase/eventbase-chat-sync.js` | Auto-sync, run unique, auto-sync avant réponse, nouveau chat, purge de suppression | `:37-77`, `:100-118`, `:204-320`, `:320-456`, `:469-574`, `:591-668` |
| `src/features/eventbase/eventbase-workflow.js` | Orchestration complète d'ingestion (préparation, boucle, reprise, verdict), grille, commit, marqueur, statut | `:76-126`, `:320-700`, `:740-1051`, `:1053-1531`, `:2040-2255` |
| `src/features/eventbase/eventbase-extractor.js` | Appel LLM, erreurs, prompt par morceau, mémoire consciente, validation de réponse, métadonnées | `:60-169`, `:233-379`, `:415-498`, `:500-790` |
| `src/features/eventbase/eventbase-schema.js` | Vocabulaire, version 1.7, validation, texte d'embedding, prompt builder | `:27-100`, `:166-263`, `:274-399`, `:416-481` |
| `src/features/eventbase/prompts-i18n.js` | Langue de l'histoire, prompt intégré localisé, bloc mémoire, exemples, consignes optionnelles | `:34-229`, `:604-883` |
| `src/features/eventbase/eventbase-store.js` | Progression, fenêtres, tip, insertion, remplacement, purge, marqueurs, épinglage | `:117-300`, `:489-589`, `:630-970`, `:997-1249`, `:1264-1500`, `:1531-1730`, `:1884-1896` |
| `src/features/eventbase/eventbase-window-grid-core.js` | Grille, plage, pas, start de grille | `:12-126` |
| `src/features/eventbase/eventbase-window-record-core.js` | Empreintes, fenêtres montrées par les événements, export | `:19-126` |
| `src/features/eventbase/eventbase-message-hash.js` | Hash nom+mots, répétitions, hashes anciens, appartenance de branche | `:38-173` |
| `src/features/eventbase/eventbase-window-replacement-core.js` | Décision de remplacement, appariement des liens/épingles/`updates` | `:41-281` |
| `src/features/eventbase/eventbase-memory-neighbors.js` | Lecture récente et similaire, délai de 3 s | `:20-129` |
| `src/features/eventbase/eventbase-memory-neighbors-core.js` | Limites 3+3, sélection des voisins, bloc mémoire, lecture de `known`/`updates` | `:34-171` |
| `src/features/eventbase/eventbase-updates-core.js` | Index des liens `updates` et résolution des chaînes à la lecture | `:20-70`, `:73-226`, `:226-381` |
| `src/features/eventbase/eventbase-state-core.js` | Index d'état et indices d'état attachés à la lecture | `:11-109` |
| `src/features/eventbase/memory-tiers.js` | Paliers, décote, détails sensoriels, consolidation | `:26-78` |
| `src/features/eventbase/eventbase-deleted-messages-core.js` | Décision de purge des événements de fin de chat | `:1-150` |
| `src/features/eventbase/extraction-coverage.js` | Couverture, passages sans mémoire | `:12-74` |
| `src/features/eventbase/recovery-windows.js` | Reconstruction des fenêtres en échec ordonnées | `:1-27` |
| `src/features/eventbase/extraction-preview.js` | Estimation avant lecture | `:15-56` |
| `src/features/eventbase/content-vectorizer.js` | Dialogue Vectorize Content, chemins manuels, reprise, estimation | `:355-613`, `:682-889`, `:969-1192`, `:1205-1242` |
| `src/features/eventbase/content-vectorizer-markup.js` | Bornes UI des fenêtres et de la concurrence, bouton d'estimation | `:176-230` |
| `src/features/eventbase/new-chat-auto-sync.js` / `-core.js` | Auto-sync des nouveaux chats | `new-chat-auto-sync.js:22-40` ; `-core.js:6-26` |
| `src/shared/extraction-budget.js` | Limites de contexte/sortie et plan de morceaux | `:3-50` |
| `src/shared/extraction-timeout.js` | Délai adaptatif et détection d'expiration | `:2-24` |
| `src/features/eventbase/eventbase-read-again*.js` | Plan et exécution de la relecture d'une plage | `eventbase-read-again.js:1-217` |
| `src/features/eventbase/eventbase-announcements.js` | Écouteurs de fin de run / événements retirés / corrigés | appelé par `src/index.js:107-129` |
| `src/features/collections/eventbase-pins.js` | Auto-épinglage Core Facts | `:24`, `:99-103` |
| `src/shared/character-evolution.js` | Validation d'`evolution` et historique de lecture | `:13-112` |
| `src/features/llm-provider/llm-provider-call.js` | Paramètres de modèle, parseur JSON tolérant | `:320-336`, `:997-1112` |
| `src/features/vector-backend/vector-api.js` | Insertion et embedding des textes, embedding de requête | `:487-516`, `:758-798`, `:889-913` |
| `src/features/settings-panel/chathistory-page-markup.js` | UI des réglages d'extraction | `:27-59`, `:116-118` |
| `src/features/settings-panel/autosync-page-markup.js` | UI auto-sync | `:33-40` |
| `src/features/settings-panel/rp-options.js` | Options RP, profil secondaire, sauvegarde locale | `:14-42` |
| `src/features/diagnostics/rp-review.js` | Revue de l'histoire (évolution, relations, qui sait quoi) | `:40-56` |
| `src/features/slash-commands/slash-commands.js` | `/vf-sync`, `/vf-vectorize` | `:134-172` |

### 5.8.2 Vérifications exécutées

Deux lots de tests ciblés ont été lancés avec Vitest sur le checkout `301c129e` (aucune modification de code) :

- **Lot 1** : 13 fichiers, **209 tests réussis** — `tests/eventbase-schema.test.js`, `tests/eventbase-extraction-prompts.test.js`, `tests/eventbase-extractor-memory.test.js`, `tests/eventbase-extractor-unusable-replies.test.js`, `tests/extraction-budget.test.js`, `tests/extraction-preview.test.js`, `tests/extraction-timeout.test.js`, `tests/eventbase-settle-lag.test.js`, `tests/eventbase-run-outcome.test.js`, `tests/eventbase-window-replacement-core.test.js`, `tests/eventbase-memory-neighbors-core.test.js`, `tests/eventbase-read-range-again.test.js`, `tests/character-evolution.test.js`.
- **Lot 2** : 12 fichiers, **214 tests réussis** — `tests/eventbase-autosync-marker.test.js`, `tests/eventbase-autosync-in-use.test.js`, `tests/autosync-collection-in-use.test.js`, `tests/eventbase-ingestion-stop.test.js`, `tests/eventbase-window-record.test.js`, `tests/eventbase-progress.test.js`, `tests/eventbase-deleted-messages-core.test.js`, `tests/eventbase-memory-aware-run.test.js`, `tests/eventbase-start-from-message.test.js`, `tests/eventbase-window-record-core.test.js`, `tests/eventbase-state.test.js`, `tests/eventbase-updates-core.test.js`.

Total : **25 fichiers, 423 tests réussis**, 0 échec. Cette vérification ne remplace pas la suite complète (déjà exécutée par le lead) et ne prouve pas la qualité de sortie avec un fournisseur réel.

### 5.8.3 Preuves les plus importantes (à retenir)

- Prompt et schéma : `src/features/eventbase/eventbase-schema.js:27-60`, `:274-399` ; `src/features/eventbase/prompts-i18n.js:604-861`.
- Boucle d'ingestion : `src/features/eventbase/eventbase-workflow.js:320-1531`.
- Fenêtres et reprise : `src/features/eventbase/eventbase-window-grid-core.js:12-126` ; `src/features/eventbase/eventbase-store.js:1255-1730` ; `src/features/eventbase/recovery-windows.js:1-27`.
- Mémoire consciente : `src/features/eventbase/eventbase-memory-neighbors.js:20-123` ; `src/features/eventbase/eventbase-memory-neighbors-core.js:34-171` ; coût d'embedding : `src/features/vector-backend/vector-api.js:889-913`.
- Auto-sync et stabilité : `src/features/eventbase/eventbase-chat-sync.js:320-574` ; `src/features/eventbase/eventbase-workflow.js:76-108`.
- Remplacement et supersession : `src/features/eventbase/eventbase-window-replacement-core.js:89-281` ; `src/features/eventbase/eventbase-updates-core.js:226-381`.
- Évolution et états : `src/features/eventbase/eventbase-schema.js:314-371` ; `src/shared/character-evolution.js:13-112` ; `src/features/eventbase/eventbase-state-core.js:68-109`.
- Profils mémoire (hors extraction) : `src/shared/memory-profiles.js:2-39` ; `src/index.js:586-591`.
- Tests ciblés : 25 fichiers, 423 tests réussis (liste en 5.8.2).

## Résumé factuel

- **Chaîne** : un appel LLM par fenêtre → tableau JSON d'événements → validation/normalisation → filtre (importance ≥ 3, ≤ 3 événements par défaut) → embedding → stockage vectoriel ; Core Facts auto-épinglés si `importance ≥ 8` et `should_persist` (`src/features/eventbase/eventbase-workflow.js:809-924`, `:915-919` ; `src/features/eventbase/eventbase-extractor.js:602-790` ; `src/features/eventbase/eventbase-store.js:489-589`).
- **Déclencheurs** : auto-sync débouncé sur MESSAGE_SENT/RECEIVED/SWIPED/DELETED, run chronométré avant réponse quand le ghosting est actif, auto-sync d'un nouveau chat, chemins manuels (Vectorize, Resume, Sync chat, `/vf-vectorize`, reprise des fenêtres en échec) ; `CHAT_CHANGED` ne planifie aucune extraction (`src/index.js:978-1000` ; `src/features/eventbase/eventbase-chat-sync.js:320-574`).
- **Schéma 1.7** : `event_type` (18 valeurs), `importance`, `summary`, `DateTime`/`scene_time`, `characters`, `informed_characters`, `locations`, `items`, `concepts`, `sub_tags`, `keywords`, `open_threads`/`resolved_threads`, `should_persist`, et en option `state_basis`, `evolution`, `sensory_detail`/`habit`, `updates` ; un prompt personnalisé doit demander lui-même les champs optionnels (`src/features/eventbase/eventbase-schema.js:27-60`, `:274-373` ; `src/features/eventbase/prompts-i18n.js:736-791`).
- **Mémoire consciente** : jusqu'à 6 voisins (3 récents + 3 similaires) ; **aucun appel LLM en plus**, mais 1 à 2 lectures `chunks/list`, **au moins 1 embedding de requête par fenêtre non vide** (jusqu'à 4 avec `eventbase_max_search_pieces`), autant de recherches, délai de 3 s, bloc mémoire sans plafond de tokens ; l'affirmation README « aucun appel modèle en plus » est un **écart** si l'on entend « aucun appel payant », et le bloc n'est pas « quelques centaines de tokens » par construction (`README.md:562` ; `src/features/eventbase/eventbase-memory-neighbors.js:31-66` ; `src/features/vector-backend/vector-api.js:889-913`).
- **`state_basis`** : demandé par le prompt intégré dès que `eventbase_state_hints` **ou** `eventbase_character_evolution` (ON par défaut) **ou** `eventbase_sensory_memory` est actif ; « Character state hints » n'est donc pas le seul déclencheur (**à nuancer** ; `src/features/eventbase/eventbase-extractor.js:570-579` ; `src/features/eventbase/eventbase-schema.js:469-475` ; `src/features/eventbase/prompts-i18n.js:876-883`).
- **Profils mémoire par personnage/livre** : uniquement des préférences de récupération (liste blanche `memoryFields`), appliqués dans `prepareReplyMemory` ; aucun effet sur l'extraction, le modèle ou la collection (**confirmé** ; `src/shared/memory-profiles.js:2-39` ; `src/index.js:586-591` ; `README.md:574`).
- **Suivi personnages/relations** : pas de registre « humans » ni de table de relations ; tout passe par les champs d'événement (`characters`, `informed_characters`, `evolution`, `state_basis`) et par des index calculés à la lecture (`src/features/eventbase/eventbase-schema.js:308-365` ; `src/features/eventbase/eventbase-state-core.js:68-109` ; `src/features/diagnostics/rp-review.js:40-56`).
- **Fiabilité et reprise** : grille stable avec fenêtre d'accueil, stabilité du dernier tour, journal de fenêtres + tip + marqueur d'auto-sync, jusqu'à 2 passes de renvoi (5 s/10 s), 3 tentatives d'insertion (5 s/10 s), découpage non récursif des fenêtres expirées, contrôle de perte silencieuse sur Qdrant ; les fenêtres non acquises ne sont jamais marquées lues (`src/features/eventbase/eventbase-workflow.js:102-108`, `:1311-1347`, `:993-1051`, `:1424-1458` ; `src/features/eventbase/eventbase-store.js:1255-1317`).
- **Limites et risques** : qualité dépendante du modèle, perte de détail par plafond/seuil, résumés et bloc mémoire non bornés, aucun schéma JSON imposé, dépendances hôte (débounce, `CHAT_CREATED`, backend), contenu privé envoyé aux fournisseurs ; qualité réelle avec un modèle et un backend réels **non vérifiée**.
- **Vérification et statut** : 25 fichiers de tests ciblés, **423 tests réussis** (0 échec) ; chaîne **globalement fidèle au README**, avec les écarts de formulation listés en 5.7.1 (mémoire consciente, `state_basis`, sortie max 4096, `updates` réécrits par le remplacement, prompt personnalisé, hedge).
