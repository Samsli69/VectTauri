# 4. Ordre d'exécution de bout en bout

Cette section décrit le déroulé réel, de l'ouverture de TauriTavern à l'après-réponse. Elle sert de fil rouge aux fiches détaillées des sections 5 à 9. Les numéros de ligne renvoient au checkout audité.

## 4.1 Cinq temporalités à distinguer

VectTauri n'exécute pas « une IA » à un seul moment. Il intervient dans cinq fenêtres temporelles :

| Temporalité | Déclencheur | Travail principal | Bloque la réponse ? |
|---|---|---|---|
| **T1 — Démarrage** | Chargement de l'extension | Migrations, interface, écouteurs, découverte des collections | Non (sauf l'étape de fusion des réglages, fatale si elle échoue) |
| **T2 — Événements du chat** | Envoi, réception, swipe, suppression d'un message | Auto-sync, extraction, nettoyage, mises à jour de lore | Non, sauf lecture dédiée avant réponse avec ghosting |
| **T3 — Avant génération** | Intercepteur `vecttauri_rearrangeChat` | Recherche EventBase, Agent Mode/StoryArc, LoreBase, Summarizer, ghosting, Core Facts, Story State, citations exactes | **Oui** : le prompt n'est pas construit tant que l'intercepteur n'a pas rendu la main |
| **T4 — Scan World Info et génération** | World Info scan, puis modèle de chat | LoreBase injecte ses picks, Living Lore remplace le texte de certaines entrées, le modèle écrit la réponse | Oui, mais le scan et la génération sont ceux de l'hôte |
| **T5 — Après génération et en arrière-plan** | Fin de génération, runs d'extraction, suppressions | Liens StoryArc, Story State, Entity-Lore, Living Lore, reçus mémoire, nettoyage différé | Non |

La lecture attentive de l'ordre est indispensable, car deux mécanismes peuvent sembler simultanés alors qu'ils sont séquencés. Par exemple, **LoreBase démarre son choix en parallèle de la recherche EventBase**, mais **ne livre ses entrées qu'après la fin des deux**, au moment du scan World Info ; l'ordre de livraison est donc bien après la préparation de la mémoire, même si l'appel au modèle a commencé plus tôt.

## 4.2 T1 — Démarrage

Le démarrage est une suite d'étapes nommées (`const initSteps`, `src/index.js:721-1045`). Chaque étape est exécutée l'une après l'autre et une erreur est journalisée sans arrêter les suivantes, **sauf** l'étape `merge-default-settings`, considérée comme fatale (`src/index.js:1047-1058`, test de fatalité `1052-1054`). L'ordre est important : il est construit pour que les clés héritées soient lues avant d'être migrées, et pour que les migrations précèdent la fusion des valeurs par défaut (`src/index.js:709-720`).

Ordre simplifié :

1. **Assainissement des réglages** : formulaires corrompus, clés de collections, registre, valeurs forcées.
2. **Migrations** : anciennes clés `eventbase_*` vers `chat_*`, renommages de connexions, suppression des réglages retirés (Semantic World Info, ChunkBase, champs de collections obsolètes), copie de la progression EventBase vers les collections.
3. **Valeurs forcées et continuité RP** : application unique de certaines valeurs, activation des options de continuité pour les installations qui ne les avaient jamais modifiées.
4. **Clés API** : capture des anciennes copies en clair avant migration vers les secrets de l'hôte et le magasin local du transport intégré.
5. **Fusion des valeurs par défaut** — seule étape fatale.
6. **Renommage des personnages et tokenizer CJK** : les noms anciens sont connus avant toute lecture ; le mode de segmentation CJK est initialisé (Jieba peut se charger en arrière-plan).
7. **Interface** : panneau de réglages, menu baguette, notice sur les connexions manuelles, état de l'auto-sync, navigateur de base.
8. **Écouteurs de fonctionnalités** : suivi des générations, de la collection en usage, LoreBase, Living Lore, Reply Lore, reçu mémoire, commandes slash.
9. **Travail réseau en arrière-plan** : découverte des collections (3 tentatives avec attente exponentielle), suppression des collections retirées, rattrapage des index Qdrant, nettoyage des fenêtres EventBase, contrôle de version du transport Similharity. La découverte des collections (3 tentatives, backoff 2 s → 10 s) est attendue à l'intérieur de `runNetworkStartup` (`src/app/network-startup.js:110-169`), mais l'étape d'initialisation ne l'attend pas : `runNetworkStartupWithRecordMigrations(settings)` est appelée sans `return` ni `await` (`src/index.js:967-979`, commentaire « Fire-and-forget »). La suppression des collections retirées, le rattrapage des index Qdrant, le nettoyage des fenêtres EventBase et le contrôle de version du transport sont lancés sans bloquer.
10. **Écouteurs d'événements du chat** : enregistrement des handlers `GENERATION_ENDED`, `MESSAGE_DELETED`, `MESSAGE_SENT`, `MESSAGE_RECEIVED`, `MESSAGE_SWIPED`, `CHAT_CHANGED`, etc. (`src/index.js:980-1034`).
11. **Annonce de l'API publique** : `announcePublicApiReady`, puis `vectfox_ready` (`src/index.js:1035-1041`).
12. **Outils agent** : enregistrement des deux outils en lecture seule auprès de TauriTavern, sans bloquer le démarrage (`src/index.js:1042-1047`).

Si le master switch est OFF, les tâches réseau sont sautées (`src/index.js:967-973`) ; les écouteurs restent enregistrés mais leurs déclencheurs ne font rien (`src/index.js:981-985`). Le réactiver relance le travail réseau sans recharger la page (`src/features/settings-panel/action-page.js:212`). Les étapes idempotentes peuvent être rejouées au démarrage suivant en cas d'échec.

## 4.3 T2 — Cycle hors génération : auto-sync et extraction

### 4.3.1 Déclencheurs

Les événements suivants passent par `onChatEvent`, une fonction **debouncée** (`src/index.js:565-572`) qui appelle `runAutoSync(settings, _lastChatTriggerEvent)` :

- `MESSAGE_SENT` (avec `noteUserMessageSent` pour le démarrage d'un nouveau chat) ;
- `MESSAGE_RECEIVED` ;
- `MESSAGE_SWIPED` ;
- `MESSAGE_DELETED`.

`CHAT_CREATED` est noté à part, et `CHAT_CHANGED` annule le départ d'un nouveau chat, met à jour l'interface, les lectures de ghosting et l'état des collections (`src/index.js:986-1013`). Une suppression de message appelle aussi `rewindStoryState` et `noteMessagesDeleted` **avant** le déclenchement de l'auto-sync (`src/index.js:989-992`).

### 4.3.2 Auto-sync

`runAutoSync` est sérialisé : un seul run à la fois ; un appel arrivé pendant le run est fusionné ou attend la fin (`src/features/eventbase/eventbase-chat-sync.js:469-517`). Si la collection du chat est absente, en pause ou n'a pas l'auto-sync, rien n'est écrit. Le run lit les **fenêtres non encore extraites** ; les messages qui n'ont pas encore stabilisé leur tour sont retenus par la règle de commit (`src/features/eventbase/eventbase-workflow.js:102-160`).

En résumé, pour chaque fenêtre :

1. le texte est nettoyé (nettoyage EventBase, suppression des balises de raisonnement intégrées au message, des balises de système de jeu, etc.) ; un bloc de raisonnement **séparé** (`extra.reasoning` / `reasoning`) est en revanche réinjecté dans l'extrait, tronqué à 600 points de code, pour aider à la date, au lieu et au moment — jamais comme source d'événements (`src/features/eventbase/eventbase-extractor.js:532-551,569-579` ; voir section 5.4.1) ;
2. si la mémoire consciente est active, les voisins sont lus (événements récents par position et recherche de similarité) avec un délai de 3 s ; cette étape peut utiliser un appel d'embedding par pièce de recherche (`src/features/eventbase/eventbase-memory-neighbors.js:18-20, 56-70, 91-119`) ;
3. le prompt d'extraction est construit et envoyé au modèle EventBase ; le résultat est validé en événements ;
4. les événements sont vectorisés (embeddings) puis insérés par lots ; l'insertion et l'extraction peuvent être pipelinées : pendant que les embeddings d'un lot s'écrivent, la fenêtre suivante est déjà en cours ;
5. la progression et le journal de fenêtres sont enregistrés ; les événements écrits peuvent remplacer ceux d'une fenêtre relue ;
6. en fin de run, les liens StoryArc des événements remplacés sont déplacés, l'événement `announceRunEnded` est émis, puis les suites sont déclenchées (voir 4.6).

L'auto-sync d'un nouveau chat est opt-in (`eventbase_auto_sync_new_chats` = false par défaut). Le dernier tour d'un chat est lu lorsque le message suivant l'a stabilisé, sauf lorsque le ghosting exige une lecture avant la réponse (4.4).

### 4.3.3 Suppression de messages

`noteMessagesDeleted` prend un **instantané** du chat au moment de la suppression et lance un nettoyage de la fin supprimée, même sans auto-sync (`src/features/eventbase/eventbase-chat-sync.js:205-238`). Le nettoyage est sérialisé et les runs d'auto-sync attendent les purges en cours avant de lire. Une suppression au milieu du chat ou un résumé qui remplace des messages est **refusé** (le récit conservé s'est déplacé) ; le refus est conservé et affiché. Une purge de sécurité est aussi rejouée avant chaque recherche (`purgeDeletedTailEventsBeforeReply`, lignes 245-288).

## 4.4 T3 — Avant la réponse : l'intercepteur

### 4.4.1 Entrée et garde-fous

Le manifeste déclare `generate_interceptor: "vecttauri_rearrangeChat"`. Le host appelle donc la fonction exportée sur `window` (`src/index.js:578-616`) après ses propres commandes slash, et jamais sur un *dry run*. La fonction :

1. détermine si c'est une **vraie réponse** : master switch actif et prompt non « quiet » (un prompt silencieux d'une autre extension ne doit pas recevoir la mémoire du dernier tour) (`src/index.js:578-582`, `src/features/eventbase/eventbase-reply.js:187-205`) ;
2. appelle `prepareReplyMemory` ;
3. celle-ci démarre immédiatement le rapport de contexte et applique le **profil mémoire** actif (personnage/livre) pour cette réponse ;
4. calcule le **budget de scène** à partir du contexte disponible et du dernier rapport de la réponse précédente ;
5. lance en parallèle :
   - le **choix LoreBase** pour cette réponse (`prepareLoreBesideRetrieval`) ;
   - l'**étape de réponse EventBase** (`runEventBaseReplyStep`).

Le résultat LoreBase n'est **pas** injecté immédiatement : il est conservé pour le scan World Info qui suit l'intercepteur. Le code bloque la livraison jusqu'à ce que la recherche EventBase et le choix LoreBase soient tous deux terminés (`src/features/lorebase/lorebase-reply.js:730-767`). C'est un point de synchronisation important : le prompt final ne doit pas partir sans que le budget partagé connaisse les octets du lore retenu.

### 4.4.2 Étape de réponse EventBase : ordre interne

Dans `runEventBaseReplyStep` (`src/features/eventbase/eventbase-reply.js:187-315`) :

1. **Effacement des blocs** EventBase, Summarizer, Core Facts, Story State et citations exactes. Le prompt d'extension est persistant chez l'hôte : ne pas l'effacer ferait réinjecter la mémoire du tour précédent (`eventbase-reply.js:112-127`).
2. **Arrêts anticipés** : prompt quiet, master switch OFF, chat absent, chat plus court que `min_chat_length`.
3. **Construction de la requête** : les derniers messages non système (`query`, 2 par défaut), dans l'ordre du plus récent au plus ancien, passés par le nettoyage de texte et la substitution des macros (`eventbase-reply.js:44-51`). Si `Search memory on each reply` est désactivé, aucune requête n'est construite et la recherche n'est pas lancée.
4. **Collection en usage** : une seule résolution `collectionInUse` pour toute la réponse ; sans collection, avertissement et repli.
5. **Purge de la fin supprimée** : attente bornée par le Retrieval timeout (`eventbase-reply.js:228-231`).
6. **Auto-sync avant réponse (si ghosting actif)** : démarrage d'un run d'auto-sync dédié, en parallèle de la recherche, pour lire le tour qui vient d'être stabilisé (`runAutoSyncBeforeReply`, lignes 233-239).
7. **Recherche EventBase** : sous `runWithinTimeLimit` et avec un budget propre ; elle peut appeler Agent Mode ou StoryArc. Le timeout global de récupération est celui de la page Core (`resolveEventBaseRetrievalTimeoutMs`).
8. **Attente de l'auto-sync** (si lancée) : bordée par le timeout de récupération ; si le temps est dépassé, le run s'arrête et la réponse part avec les messages non lus.
9. **Trois lectures en parallèle** :
   - lecture de ce qu'EventBase a déjà lu (pour le ghosting) — `loadMessagesReadForGhosting` ;
   - **Summarizer Injection** — les derniers événements, sans recherche ;
   - **Core Facts + Story State** — les événements épinglés sont lus par identifiant ; la note Story State est injectée.
10. **Ghosting** : une fois les lectures terminées, les messages déjà lus sont retirés du prompt, sous réserve des nécessités de World Info et des résumés déclarés comme « sources » (`eventbase-reply.js:283-292`).
11. **Citations exactes** : si l'option est active, la recherche est **différée** par un callback jusqu'à ce que le texte LoreBase soit connu ; `prepareLoreBesideRetrieval` l'exécute après la fin du choix LoreBase et avant de livrer les picks (`eventbase-reply.js:294-303`, `lorebase-reply.js:748-767`).
12. **Finalisation** : si le budget partagé est actif, l'étape retourne une fonction `finalize` ; elle est appelée après que les octets LoreBase sont connus, pour ajuster le bloc EventBase au budget restant (`src/index.js:600-610`).
13. **Rapport de contexte** : les tailles et blocs sont enregistrés, le rapport est finalisé à la fin de la génération ; l'aperçu mémoire peut être affiché si l'option est active (`src/index.js:609-613`).

### 4.4.3 Recherche EventBase : les trois branches

Dans `runEventBaseRetrieval` (`src/features/eventbase/eventbase-workflow.js:1641-...`) :

- les collections éligibles sont déterminées (collection propre, autres collections verrouillées sur ce chat, archives) ;
- une recherche réutilisée peut être servie si le message, la requête, les collections et les réglages n'ont pas changé (swipe/regenerate) ;
- les archives sont cherchées en plus ;
- `retrieveEventsForTurn` choisit la branche : **StoryArc** si actif, sinon **Agent Mode** si actif, sinon recherche simple ;
- pour la recherche simple : embedding de la requête, recherche dense et/ou sparse/hybride, filtres, fusion éventuelle, re-rank, déduplication, limites de contexte et de budget ;
- Agent Mode ajoute un appel planificateur, des recherches parallèles et jusqu'à 5 événements supplémentaires ;
- StoryArc peut appeler le routeur, lire les liens et construire un bloc chronologique, puis éventuellement demander un découpage du bloc ;
- les métadonnées de trace sont enregistrées pour Last retrieval et le reçu mémoire ;
- le bloc est formaté, protégé contre les macros/balises, puis placé dans l'emplacement EventBase.

### 4.4.4 LoreBase : parallèle mais livré après

Le choix LoreBase démarre **avant** la recherche EventBase et s'exécute pendant celle-ci (`lorebase-reply.js:748-756`). Il lit les livres sélectionnés, le choix d'Accuracy, le budget de lore et, selon le mode :

- **Fast and Cheap [Jev]** : éventuelle recherche vectorielle si plus de 100 entrées, puis une ou des questions à Jev ; les entrées au-dessus de 0,25 sont retenues ;
- **Accurate and Fast [Jev]** : même première passe, puis une seconde passe de Jev sur les parties des meilleures entrées ;
- **High Accuracy** : un appel au modèle LoreBase, qui choisit les entrées en lisant titres, clés, descriptions et personnages présents (et éventuellement un « Second look »).

La livraison se fait par le scan World Info de l'hôte, pas par un simple texte libre : à `WORLDINFO_ENTRIES_LOADED`, VectTauri retire leurs clés aux entrées qu'il décide, pour que SillyTavern ne les envoie pas par le mécanisme ordinaire, puis, à `WORLDINFO_SCAN_DONE`, ajoute les picks retenus avec leur budget (`src/features/lorebase/lorebase-delivery.js:1-50`). Les picks sont jugés **après** les entrées propres de SillyTavern, et le plus nécessaire passe même s'il reste peu de budget. Des toasts signalent les picks coupés. C'est ce qui permet à LoreBase de remplacer le déclenchement par mots-clés sans perdre les règles de budget de World Info.

Si le choix échoue ou dépasse son délai, un toast l'explique et la réponse continue sans les entrées LoreBase (`Doc/features/lorebase.md`).

### 4.4.5 Après l'intercepteur

SillyTavern reprend :

- son **scan World Info** : LoreBase insère ses picks, Living Lore remplace le texte de certaines entrées (dans la copie du scan, pas dans le lorebook d'origine) ;
- **Reply Lore** enregistre les entrées effectivement activées, pour le menu baguette ;
- le modèle de chat rédige la réponse, avec les blocs de mémoire placés par l'extension.

Le reçu « N souvenirs utilisés » est ajouté sous la réponse rendue ; il lit la trace de récupération et ouvre Last retrieval sans réécrire le message (`src/features/recap/memory-receipt.js:1-5`).

## 4.5 T4 — Scan World Info, Living Lore et génération

Trois acteurs distincts interviennent dans la construction finale du prompt :

| Acteur | Moment | Effet |
|---|---|---|
| **SillyTavern World Info** | Scan des livres | Active les entrées par mots-clés et applique son budget |
| **LoreBase** | `WORLDINFO_ENTRIES_LOADED` puis `WORLDINFO_SCAN_DONE` | Retire les clés des entrées concernées, ajoute ses picks après les entrées de SillyTavern |
| **Living Lore** | Quand le scan construit le texte des entrées | Remplace, pour ce chat seulement, le texte d'une entrée par sa version mise à jour |

Entity-Lore et Living Lore n'écrivent pas au moment de la génération : leurs runs sont déclenchés **après** des runs EventBase, ou à la demande de l'utilisateur. La génération elle-même ne modifie jamais le lorebook d'origine par l'action de Living Lore ; les mises à jour sont stockées dans l'état du chat et appliquées à la copie du scan.

## 4.6 T5 — Après génération et en arrière-plan

Plusieurs chaînes se déclenchent en cascade, sans bloquer la réponse :

1. **Fin de génération** : `finishContextReport` ferme le rapport de contexte (`src/index.js:986`). Le reçu mémoire est déjà rendu sous la réponse.
2. **Auto-sync post-réponse** : `MESSAGE_RECEIVED` déclenche l'auto-sync debouncé. Le dernier tour peut rester en attente jusqu'à ce que le message suivant le stabilise.
3. **Fin d'un run EventBase** (`endRun` puis `announceRunEnded`, `src/features/eventbase/eventbase-workflow.js:660-681`) :
   - les liens StoryArc des événements remplacés sont déplacés vers les remplaçants ;
   - les listeners de `src/index.js:108-125` sont appelés :
     - **API publique** : `vectfox_eventbase_synced` ;
     - **Entity-Lore** : jusqu'à 5 entrées écrites ou mises à jour si le run a ajouté des événements et si Entity-Lore est actif ;
     - **Living Lore** : jusqu'à 5 entrées revues si le run a ajouté des événements et si Living Lore est actif ;
     - **suggestions de fusion de noms** : calcul déterministe (sans LLM) pour proposer des noms qui semblent désigner un même personnage.
   - **Story State** : si l'auto-sync a traité au moins une fenêtre, `onExtractionRun` est lancé de manière asynchrone (mise à jour selon la cadence configurée). Pour une ingestion manuelle complète réussie, `onFullIngestionRun` peut créer la note si elle n'existe pas.
   - **StoryArc** : après une ingestion, les nouveaux événements sont liés en arrière-plan (`linkNewStoryEvents`), sauf si le run est une relecture (le caller s'en charge). Pendant une génération, ce lien est différé à `GENERATION_ENDED` pour ne pas concurrencer les appels de la réponse (`src/features/eventbase/story-arc-links.js:760-840`).
4. **Suppression ou édition d'événement** : les listeners `onEventsRemoved` / `onEventCorrected` déclenchent la vérification des preuves de Living Lore ; Story State et l'index de sujets sont mis à jour par leurs propres chemins.
5. **Prochaine réponse** : l'intercepteur reprend au début du cycle.

## 4.7 T2 bis — Vectorisation manuelle et relecture

En dehors de l'auto-sync, l'utilisateur peut lancer une **vectorisation complète**, une **reprise**, une **relecture d'une plage** ou un **fork**. Ces chemins partagent le même moteur d'ingestion (`runEventBaseIngestion`) avec des paramètres différents :

- `startFromMessage`, `endAtMessage`, `isReadingAgain`, `gridStart` ;
- `recovery` pour reprendre des fenêtres en échec ;
- `parallelWindows` (jusqu'à 8, 3 par défaut en vectorisation) ;
- `collectionIdOverride` en cas de nouvelle collection ou d'import.

Une vectorisation complète réussie déclenche en plus :

- la création éventuelle de la note Story State (`onFullIngestionRun`) ;
- les liens StoryArc si le mode est actif ;
- les écritures Entity-Lore/Living Lore via le même `announceRunEnded`.

Une **relecture de plage** remplace les événements de la plage, déplace les liens et laisse le caller gérer les liens StoryArc des nouveaux événements (`eventbase-workflow.js:660-681`). Une extraction **avec chevauchement** peut couvrir une transition sans la lire ; les fenêtres en échec sont signalées et reprenables.

## 4.8 Ce qui appelle un LLM, et quand

| Appel | Déclencheur | Bloque la réponse ? | Périodicité / coût |
|---|---|---|---|
| Extraction EventBase | Auto-sync ou vectorisation | Non, sauf auto-sync préalable liée au ghosting | 1 appel par fenêtre ; fenêtre de 2 messages par défaut |
| Embedding de requête | Recherche EventBase | Oui, dans le temps de retrieval | 1 par pièce de requête |
| Embedding des événements | Écriture d'événements | Non (dans l'extraction) | 1 par événement / lot |
| Voisins similaires (mémoire consciente) | Avant chaque fenêtre d'extraction | Non | 1 recherche + embedding par pièce ; plafonné à 3 s |
| Agent Mode — planificateur | Ajout à la recherche de base, si actif | Oui | 1 appel par réponse ; Qdrant uniquement |
| StoryArc — routeur | Recherche, si mode actif | Oui | 1 appel par message ; peut être suivi d'un pick de fils et d'une coupe de bloc ; les liens sont générés après les runs |
| StoryArc — liens | Après run, ou à la demande | Non | 1 appel par lot d'événements ; lié aux événements |
| LoreBase — clés/descriptions | Génération des clés, à la demande ou à l'activation | Non | 1 appel par entrée, une fois |
| LoreBase — Jev | À chaque réponse, mode Jev | Oui (dans la préparation) | 1 ou 2 appels par réponse, plus recherche éventuelle |
| LoreBase — High Accuracy | À chaque réponse, mode High | Oui | 1 appel par réponse (2 avec Second look) |
| Entity-Lore | Après un run qui ajoute des événements | Non | Vérification des noms (1 à 2 appels) + 1 appel par personnage dû, plafonné |
| Living Lore | Après un run ; puis Jev + rédaction | Non | Jev (jusqu'à 2) + 1 rédaction par entrée due |
| Story State | Après auto-sync, manuel, ou reconstruction | Non (asynchrone) | 1 appel par mise à jour |
| Banc LoreBase — juge | Action explicite de l'utilisateur | Non | 1 appel par scène |
| Recall Lab | Action explicite | Non | Embeddings de requêtes facturables ; aucun LLM |

Les coûts ne sont pas centralisés dans une facture unique : chaque fournisseur applique son tarif. VectTauri expose les **tokens** rapportés par les fournisseurs et, pour OpenRouter, peut lire un prix ; l'estimation complète reste indicative. Les passes coûteuses (vectorisation complète, relecture, liens) affichent généralement un décompte d'appels avant confirmation.

## 4.9 Réglages par défaut et effet sur l'ordre réel

Au commit audité, les interrupteurs principaux sont dans `src/index.js`. Il est utile de savoir ce qui s'exécute **sans configuration supplémentaire** :

| Réglage | Défaut | Conséquence |
|---|---|---|
| Master switch | ON | L'extension travaille |
| Recherche EventBase à chaque réponse | ON | La recherche a lieu |
| `query` | 2 | Deux derniers messages non système |
| Top-K EventBase | 10 | 10 événements demandés (avec sur-échantillonnage) |
| Summarizer Injection | OFF | Pas d'injection des N derniers événements |
| Ghosting | OFF | Pas de retrait de messages |
| Agent Mode | OFF | Pas de planificateur |
| StoryArc | OFF | Pas de routeur ni de liens automatiques |
| `story_arc_auto_link` | ON | Ne s'applique que si StoryArc est actif |
| LoreBase | OFF | Pas de sélection LLM/Jev |
| Entity-Lore | OFF | Pas de fiches automatiques |
| Living Lore | OFF | Pas de mise à jour d'entrées |
| Story State | OFF | Pas de synthèse d'état |
| Core Facts | 0 | Pas d'événements épinglés injectés |
| Citations exactes | ON | Recherche des mots exacts dans les messages anciens |
| Budget de scène / profil automatique | ON | La mémoire est plafonnée selon la scène |
| Auto-sync d'un nouveau chat | OFF | Une collection doit être créée/verrouillée |
| Mémoire consciente | OFF | Pas de lecture de voisins avant extraction |
| Consolidation des souvenirs | ON | Déduplication des copies verbatim non critiques |

**Conséquence** : sur une installation neuve et sans options avancées, l'essentiel du travail d'IA en production est l'**extraction** (une fois la collection créée) et la **récupération** hybride/re-rank. Les fonctions les plus coûteuses et les plus intrusives (LoreBase, Entity-Lore, Living Lore, Story State, Agent Mode, StoryArc, Summarizer, Ghosting, Core Facts, mémoire consciente) doivent être activées et leur coût anticipé.

**Neuf réglages de continuité sont toutefois actifs par défaut** : profil de contexte automatique, budget de scène, rappel des fils ouverts, rappel par date, citations exactes, indices d'état, évolution des personnages, Memory tiers et consolidation des souvenirs (`src/index.js:396-409`). Lors de la première mise à jour, le code active même une paire dont les deux options étaient coupées, sauf si l'une était déjà active (`src/index.js:840-853`) ; la migration ne couvre que quatre paires et ne traite pas « Quote exact words » comme une paire. Le README parle de « huit options » et présente chaque ligne comme une paire (`README.md:202,478-486`), ce qui ne correspond pas exactement aux neuf interrupteurs du code (voir 11.4 n° 17).

## 4.10 Ou l'ordre peut se rompre

- **Stop utilisateur** : l'intercepteur reçoit un signal ; il annule les appels et n'injecte pas de mémoire partielle. Un auto-sync déjà en cours est laissé à son propre run.
- **Timeout** : chaque étape a sa limite ; la réponse part sans le bloc concerné. Les timeouts de recherche et d'auto-sync avant réponse sont bornés par le Retrieval timeout.
- **Panne du backend** : l'auto-sync s'arrête et prévient ; la recherche EventBase échoue proprement ; la réponse peut continuer avec les autres blocs. Le diagnostic Qdrant est visible.
- **Modèle invalide ou clé refusée** : l'extraction s'arrête pour la collection et un message persistant invite à corriger ; les liens StoryArc sont annulés par lot et signalés.
- **Chat changé en cours de run** : les résultats d'un run de récupération ne sont pas publiés dans le nouveau chat ; auto-sync cible le chat ouvert et vérifie son identité.
- **Suppression au milieu / résumé** : le nettoyage est refusé ; les événements restent mais sont marqués et signalés.
- **LoreBase en échec** : la réponse continue sans ses entrées, avec un toast et un rapport dans le testeur.
- **Ghosting incapable de déterminer ce qui est lu** : replay refusé pour les messages non lus, avertissement dans le contexte ; les messages restent.

L'ordre décrit dans cette section est le cas nominal. Les sections 5 à 9 entrent dans le détail de chaque mécanisme, de ses options et de ses conditions d'échec.
