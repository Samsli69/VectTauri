# 8. Lore et narration : sélection, écriture et entretien du lore par IA

> **Périmètre.** LoreBase, Entity-Lore, Living Lore, StoryArc, Reply Lore, récapitulatifs/mémoire, Text Cleaning et tout appel LLM qui écrit, sélectionne ou juge du lore. Sont exclus les détails d'extraction et de recherche EventBase (autres sections), ainsi que l'infrastructure embeddings/LLM ; ils ne sont cités qu'à leur point de raccordement. Commit audité : `301c129eba4b7ec2678a8035170ed4ab19150fa3`.
>
> **Statuts** (repris de la section 1) : **Confirmé** = comportement lisible dans le code et couvert par un test ciblé ; **À nuancer** = le code confirme une partie seulement de la formulation ; **Écart** = la documentation promet davantage que le code ; **Non vérifié** = exige un fournisseur réel ou une mesure non refaite.

## 8.1 Fonctions à ne pas confondre

| Nom | Ce que fait l'IA | Ce qu'elle ne fait pas |
|---|---|---|
| **LoreBase** | Choisit, à chaque réponse, quelles entrées de lorebook déjà écrites envoyer ; un modèle écrit les **clés et descriptions** des entrées sélectionnées. | Ne réécrit pas le texte des entrées du lorebook ; ne crée pas de nouvelle entrée de contenu. |
| **Entity-Lore** | **Écrit et met à jour** une entrée de personnage nommé à partir des événements EventBase, dans un livre propre au chat. | Ne décide pas de l'envoi (c'est LoreBase) ; ne suit pas les entrées qu'elle n'a pas écrites. |
| **Living Lore** | **Corrige** le texte d'entrées existantes (`find`/`replace`) quand l'histoire les rend fausses ; le résultat vit dans les métadonnées du chat. | N'écrit jamais dans le lorebook, ne crée pas d'entrée, ne change ni clés ni vecteurs. |
| **StoryArc** | Relie les événements en fils narratifs, route chaque message vers une recherche chronologique, choisit des fils et découpe un bloc d'événements. | N'écrit pas de lorebook ; ses fusions/scissions d'entités sont stockées dans les métadonnées de collection. |
| **Reply Lore** | Aucune IA : **montre** les entrées que le scan World Info de la dernière réponse a réellement activées. | Ne sélectionne rien, n'écrit rien, ne survit pas au rechargement. |
| **Récapitulatifs** | Aucune IA au moment de la consultation : « Where were we? » et le reçu « N memories used » lisent la mémoire déjà extraite. | Ne génèrent pas de résumé ; l'injection du récapitulatif récent affiche des événements EventBase (section EventBase). |
| **Text Cleaning** | Aucune IA : expressions régulières appliquées avant extraction, recherche et lecture de scène. | N'appelle pas de modèle, ne reformule rien. |
| **Banc LoreBase** | **Juge** des scènes pour proposer des labels, puis mesure *recall*, *precision* et F2 des picks. | Ne modifie aucun réglage ; ses chiffres sont des propositions à relire. |

## 8.2 Vue d'ensemble et chronologie

### 8.2.1 Tableau des moments d'exécution

| Moment | Traitement | Appel LLM ? |
|---|---|---|
| **Avant la génération** (intercepteur) | LoreBase prépare son pick **en parallèle** de la recherche EventBase ; StoryArc route le message et peut lancer sa recette. | Oui : pick LoreBase (0–2 appels Jev, ou 1–2 appels au modèle LoreBase) ; routeur StoryArc (1 appel), puis éventuellement *thread pick* et *cut*. |
| **Pendant le scan World Info** | Living Lore substitue le texte vivant des entrées ; LoreBase arme le scan et fait passer ses picks après les entrées du lorebook ; Reply Lore observe les entrées activées. | Non. |
| **Après la réponse** (fin de run EventBase) | Entity-Lore écrit ≤ 5 entrées ; Living Lore vérifie ≤ 5 entrées ; suggestions de fusion (sans LLM) ; liens StoryArc des nouveaux événements en arrière-plan. | Oui : Entity-Lore (nom + rédaction), Living Lore (réécriture + Jev éventuel), liens StoryArc (par lots de 5). |
| **À la demande** | Génération des clés/vecteurs, Run now, Check now, Regenerate links, Try a pick, Try Jev, `Propose labels`/`Run`/`Tune` du banc, « Where were we? », Reply Lore. | Selon l'action ; Reply Lore et le récapitulatif : aucun. |

Le câblage central est dans `src/index.js` : les listeners de fin de run EventBase appellent Entity-Lore, Living Lore et les suggestions de fusion dans cet ordre (`src/index.js:107-128`), et l'intercepteur de génération appelle `prepareLoreBesideRetrieval` (`src/index.js:578-612`). L'ordre d'initialisation place l'écoute Living Lore après LoreBase, pour que les livres ajoutés par LoreBase soient déjà dans le scan (`src/index.js:949-959`).

Les liens StoryArc des nouveaux événements ne passent pas par ce listener : ils sont lancés en arrière-plan par le workflow EventBase après la fin du run, sauf relecture d'une plage qui les laisse à son appelant (`src/features/eventbase/eventbase-workflow.js:1509-1519`). Les suggestions de fusion de noms sont appelées par le listener de fin de run, sans LLM (`src/index.js:115`).

### 8.2.2 Diagramme de séquence simplifié

```mermaid
sequenceDiagram
    participant U as Utilisateur
    participant ST as SillyTavern
    participant VT as VectTauri
    participant LLM as Modèle / Jev
    participant Q as Qdrant
    U->>ST: Envoyer / swiper / régénérer
    ST->>VT: génération (GENERATION_AFTER_COMMANDS)
    VT->>VT: régler le conflit Vector Storage
    ST->>VT: intercepteur vecttauri_rearrangeChat
    par Recherche mémoire
        VT->>Q: recherche EventBase / StoryArc (routeur + recette)
        VT->>LLM: routeur StoryArc (± thread pick, ± cut)
    and Pick LoreBase
        VT->>Q: clés, vecteurs, scène
        VT->>LLM: Jev (notation) ou LoreBase (choix)
    end
    VT->>VT: garder les picks jusqu'au scan
    ST->>VT: WORLDINFO_ENTRIES_LOADED
    VT->>VT: Living Lore remplace le texte, puis LoreBase arme le scan
    ST->>VT: WORLD_INFO_ACTIVATED
    VT->>VT: Reply Lore note les entrées activées
    ST-->>U: Réponse générée
    ST->>VT: fin de run EventBase (auto-sync)
    VT->>LLM: Entity-Lore (nom + entrées), Living Lore (réécriture ± Jev), liens StoryArc
    VT->>VT: suggestions de fusion (sans LLM)
```

Le détail exact des `await` est dans `prepareLoreBesideRetrieval` : le pick démarre sans être attendu, la recherche se déroule, puis les picks sont gardés **seulement quand les deux sont finis** ; un `Stop` utilisateur annule le pick et n'injecte rien (`src/features/lorebase/lorebase-reply.js:748-768`). Un run sans pick pose explicitement `null`, pour qu'un scan ne récupère jamais les picks d'une génération précédente (`src/features/lorebase/lorebase-reply.js:748-749`).

### 8.2.3 Nettoyage du texte le long de la chaîne

Le nettoyage de texte est un préprocesseur **déterministe** : motifs intégrés, préréglage, motifs personnalisés. Il s'applique avant la lecture des messages par EventBase (`src/features/eventbase/eventbase-extractor.js:534`), avant le routeur et les tours récents de StoryArc (`src/features/eventbase/agentic-retrieval.js:985`), avant la scène LoreBase (`src/features/lorebase/lorebase-scene.js:17-18`), avant la langue du récit (`src/features/eventbase/story-language.js:31`) et avant les citations exactes (`src/features/eventbase/exact-quotes.js:36`). Les réponses des modèles passent, elles, par `stripReasoningBlocks` dans la connexion LoreBase (`src/features/lorebase/lorebase-connection.js:24,184`). Les blocs de raisonnement et de jeu sont retirés même si l'utilisateur a choisi de ne rien nettoyer (`src/features/text-cleaning/text-cleaning.js:509-575`).

### 8.2.4 Où vivent les données

| Donnée | Support | Référence |
|---|---|---|
| Sélections et verrous chat/personnage de LoreBase | Réglages, `lorebase_books` | `src/features/lorebase/lorebase-books.js:32-49` |
| Clés/descriptions LoreBase | Qdrant, via les routes Similharity | `src/features/lorebase/lorebase-keys.js:1-18` |
| Vecteurs LoreBase | Qdrant, un point par partie | `src/features/lorebase/lorebase-vectors-core.js:36-42` |
| Livres ajoutés au chat, épingles, report | Métadonnées du chat (`vectfox_chat_lorebooks`, `vectfox_lorebase_pins`, `vectfox_lorebase_recent`) | `src/features/lorebase/lorebase-chat-books.js:37-53`, `src/features/lorebase/lorebase-pins.js:12`, `src/features/lorebase/lorebase-carry.js:15` |
| Versions Living Lore | Métadonnées du chat (`vecttauri_living_lore`) | `src/shared/living-lore-core.js:28-30` |
| Record Entity-Lore | Métadonnées de collection (`entityLore`) | `src/features/entity-lore/entity-lore.js:1285-1287` |
| Liens narratifs | Champ `story_links` des points d'événements Qdrant | `src/features/eventbase/story-arc-links.js:290-299` |
| Fusions, noms masqués, suggestions refusées | Métadonnées de collection | `src/features/eventbase/story-arc-entities.js:23-84` |
| Labels du tester pour le banc | Métadonnées du chat (`vectfox_lorebase_bench_labels`) | `src/features/lorebase/lorebase-bench-labels.js:9-23` |
| Picks, Reply Lore, reçu mémoire | Mémoire de page / DOM uniquement | `src/features/lorebase/lorebase-reply.js:748-768`, `src/features/reply-lore/reply-lore.js:19-22`, `src/features/recap/memory-receipt.js:1-5` |

## 8.3 Concepts d'IA mobilisés

| Concept | Où | Ce que le code décide réellement |
|---|---|---|
| **LLM-as-selector** | pick LoreBase High Accuracy ; *thread pick* et *cut* StoryArc | Le modèle lit une scène et une table des matières, ou une liste de fils / d'événements, et renvoie des **numéros** ; le code valide ces numéros, les déduplique et applique les limites (`src/features/lorebase/lorebase-pick-core.js:126-145`, `src/features/eventbase/story-arc-core.js:561-582`). |
| **Modèle de décision probabiliste (« Jev »)** | notation des entrées et des parties dans LoreBase ; avant/après réécriture dans Living Lore | Le modèle renvoie une probabilité de « oui » par question ; le code fixe les seuils (0,25 ; 0,30 ; 0,50 ; 0,10) et ne laisse pas le modèle décider seul (`src/features/lorebase/lorebase-jev-core.js:18-24,108-120`, `src/features/lorebase/lorebase-jev-parts-core.js:16-30`, `src/features/living-lore/living-lore-jev-core.js:9-12,66,75-78`). |
| **LLM-as-router** | StoryArc, chaque message | Le routeur renvoie `{shape, subject}` ; une forme inconnue retombe sur `scene`, une forme reconnue sans recette garde le chemin normal (`src/features/eventbase/story-arc-core.js:172-208`). |
| **LLM-as-writer** | clés/descriptions LoreBase ; entrées Entity-Lore ; notes de tranches | Le modèle écrit un JSON ou du texte balisé ; le code impose un format et rejette ce qui ne le respecte pas (`src/features/lorebase/lorebase-keys-core.js:110-147`, `src/features/entity-lore/entity-lore-prompts.js:198-312`). |
| **LLM-as-editor avec preuve** | Living Lore | Le modèle propose des edits `find`/`replace` citant des numéros d'événements ; le code vérifie l'unicité du passage, l'existence de l'événement, la taille maximale, puis Jev peut exiger une preuve (`src/features/living-lore/living-lore-core.js:268-299`, `src/features/living-lore/living-lore-jev-core.js:45-78`). |
| **LLM-as-judge / labellisation** | banc LoreBase | Le juge propose `needed` par entrée ; l'utilisateur coche ; le score est calculé localement (`src/features/lorebase/lorebase-bench-judge-core.js:9-16`, `src/features/lorebase/lorebase-bench-core.js:269-313`). |
| **Récupération vectorielle + graphe** | recherche des 100 meilleures entrées de Jev ; StoryArc | Les vecteurs présélectionnent, puis un graphe `story_links` est parcouru ; une couverture ≥ 90 % d'événements décidés est exigée pour utiliser les liens (`src/features/lorebase/lorebase-jev-core.js:20-24,212-251`, `src/features/eventbase/story-arc-core.js:419-497`, `src/features/eventbase/story-arc-links-core.js:65-66`). |
| **Heuristiques déterministes** | suggestions d'entrées, fusions de noms, suggestions de fusion, couverture des liens | Recommandation locale « Suggested for LoreBase » ; parties de noms ; aucun appel LLM (`src/features/lorebase/lorebase-selection-core.js:103-117`, `src/features/eventbase/story-arc-merge-suggestions-core.js:1-14`). |

## 8.4 LoreBase : choisir les entrées avant la réponse

### 8.4.1 Déclencheur et conditions

- **Conditions d'action** : VectTauri et l'interrupteur LoreBase allumés, backend **Qdrant**, et recherche World Info de SillyTavern (Vector Storage) éteinte ; sinon `loreBaseInactiveReason` donne la raison (`src/features/lorebase/lorebase-switch.js:41-56`). L'activation propose de couper cette recherche et de générer les clés/vecteurs manquants (`src/features/lorebase/lorebase-vector-storage.js:1-10`).
- **Générations concernées** : envoi normal, swipe, régénération, continuation, ou génération silencieuse « quiet-to-loud » ; jamais `impersonate`, un dry-run ou une génération silencieuse ordinaire (`src/features/lorebase/lorebase-reply-core.js:18-20,82-84`).
- **Conflit Vector Storage** : si la recherche World Info est réactivée, `settleVectorStorageConflict` pose la question avant le pick (`src/features/lorebase/lorebase-reply.js:115-129`).
- **Livres participants** : ceux que SillyTavern charge (globaux, personnage, chat, persona) plus ceux ajoutés au chat par LoreBase, sans doublons (`src/features/lorebase/lorebase-reply-core.js:97-107`) ; ces derniers ne se chargent que tant que LoreBase agit (`src/features/lorebase/lorebase-delivery.js:161-177`).

### 8.4.2 Sélections, entrées décidées et entrées prêtes

- **Sélection** : un livre n'a d'effet que si le chat utilise une sélection verrouillée sur lui, sinon sur son personnage (`src/features/lorebase/lorebase-selections-core.js:77-82`). Un livre peut avoir plusieurs sélections ; entrées et verrous sont dans les réglages, sous `lorebase_books`, jamais dans le lorebook (`src/features/lorebase/lorebase-books.js:1-17,32-39`).
- **Livres ajoutés** : ils vivent dans les métadonnées du chat (`vectfox_chat_lorebooks`, `src/features/lorebase/lorebase-chat-books.js:37-53`), et peuvent être ajoutés au chat ou au personnage par *Add a lorebook* (`src/features/lorebase/lorebase-chat-books.js:1-25`).
- **Entrées décidées** : il faut qu'elles soient sélectionnées, activées dans SillyTavern, et que `undecidableReasonOf` soit nul (ni constante, ni sticky, ni cooldown, ni ligne `@@activate`/`@@dont_activate`, ni vide) (`src/features/lorebase/lorebase-reply-core.js:109-151`).
- **Entrées prêtes** : il faut des **clés** stockées et des **vecteurs du modèle d'embedding courant** (`src/features/lorebase/lorebase-readiness.js:1-19`). Les entrées sélectionnées non prêtes sont écartées et signalées une fois par chat, avec leur nombre (`src/features/lorebase/lorebase-reply.js:208-247,255-270`).
- **Stockage** : les clés et vecteurs vivent dans Qdrant ; un compte partage une collection `vf_lorebase_<compte>`, ou `vecttauri_main` (ou la collection nommée par `qdrant_shared_collection`) si l'option est activée (`src/features/lorebase/lorebase-vectors-core.js:36-42`, `src/features/lorebase/lorebase-storage.js:1-25`).

### 8.4.3 Les trois modes de sélection

| Mode (`lorebase_accuracy`) | Ce qui est appelé | Règle de sélection | Préréglages au choix de l'Accuracy |
|---|---|---|---|
| **Fast and Cheap [Jev]** (défaut) | Jev, une question par entrée | Retient les entrées notées **> 0,25**, meilleures d'abord ; remplit le budget et **s'arrête au premier refus** ; au-delà de 100 entrées, une recherche vectorielle présélectionne 100 entrées (et éventuellement 20 entrées nommées par la scène) | Pick limit 6, Lore budget 4 000 |
| **Accurate and Fast [Jev]** | Jev, puis Jev sur les **parties** des meilleures entrées | Retient les parties notées **≥ 0,30**, meilleures d'abord, jusqu'au premier refus ; une entrée dont toutes les parties sont retenues part entière | Pick limit 6, Lore budget 4 000 |
| **High Accuracy** | Le modèle LoreBase | Le modèle choisit lui-même les entrées, au plus *Pick limit*, dans une table des matières ; les picks partent entiers dans le budget | Pick limit 12, Lore budget 6 000 |

Sources : constantes et seuils (`src/features/lorebase/lorebase-jev-core.js:18-24`, `src/features/lorebase/lorebase-jev-parts-core.js:16-30`, `src/features/lorebase/lorebase-reply-core.js:41-58`) ; présélection au-delà de 100 entrées (`src/features/lorebase/lorebase-jev-core.js:212-251`) ; préréglages appliqués par la liste *Accuracy* (`src/features/settings-panel/lorebase-accuracy-setting.js:24-36`). Les options `lorebase_jev_descriptions` et `lorebase_jev_scene_keys` sont désactivées par défaut (`src/index.js:300-301`) ; elles ajoutent la description à chaque question et jusqu'à 20 entrées nommées par la scène (`src/features/lorebase/lorebase-jev-core.js:77-90,65-74`).

**Scène lue par le pick.** Elle est composée des **6 derniers messages** jusqu'au dernier message utilisateur inclus, sans les réponses précédentes lors d'un swipe/régénération et sans messages système. Chaque texte est paramétré dans SillyTavern, nettoyé par Text Cleaning puis privé des blocs de raisonnement et de jeu (`src/features/lorebase/lorebase-scene-core.js:8-53`, `src/features/lorebase/lorebase-scene.js:11-27`). Le pick lit le chat stocké, pas la copie de travail de l'intercepteur que le ghosting modifie (`src/features/lorebase/lorebase-scene.js:1-5`).

**Prompt High Accuracy.**

- System prompt : rôle « tu ne vois jamais le texte du lorebook », table des matières numérotée en fin de prompt, une entrée par ligne `titre (clés) — description` (`src/features/lorebase/lorebase-pick-core.js:33-50,92-113`).
- Message utilisateur : scène, consigne de choisir ce que font les messages de la scène (pas seulement le dernier), invitation à choisir aussi les personnages présents, et format attendu `{"entries":[{"number":…,"basis":…,"certain":…,"why":…,"needs":…}]}` (`src/features/lorebase/lorebase-pick-core.js:37-50`).
- Réponse : numéros entiers présents dans la table, une seule fois, ordre conservé, troncature au *Pick limit* ; les items hors table sont comptés et ignorés (`src/features/lorebase/lorebase-pick-core.js:126-145`).
- Limite : *Pick limit* 6 par défaut, 1 à 12 (`src/features/lorebase/lorebase-pick-core.js:17-30`).
- **Second look** (option `lorebase_second_look`, off par défaut) : seconde table limitée à 8 entrées que les 2 derniers messages nomment par leurs clés et que le premier pick a laissées, puis au plus 3 picks ; uniquement en High Accuracy (`src/features/lorebase/lorebase-extras-core.js:278-303`, `src/features/lorebase/lorebase-reply.js:467-494`).

**Prompt Jev et parties.**

- État : en-tête « The chat so far… » suivi de la même scène (`src/features/lorebase/lorebase-jev-core.js:33,49-51`).
- Une question par entrée : `Does the next reply need the lorebook entry "<titre>" (about: <clés>)?`, éventuellement suivie de sa description (`src/features/lorebase/lorebase-jev-core.js:84-90`). Jev ne reçoit pas le texte de l'entrée.
- Appel : route Similharity `/api/plugins/similharity/lorebase/decisions`, sur un profil OpenRouter/Custom choisi pour Jev ; la clé n'est jamais transmise au client (`src/features/lorebase/lorebase-jev.js:20-49,66-115`).
- Égalités : ordre de la recherche s'il existe, sinon ordre de la table (`src/features/lorebase/lorebase-jev-core.js:92-118`).
- Mode « parties » : Jev lit les meilleures entrées découpées par le *splitter*, dans la limite de deux fois le Lore budget ; une entrée contenant du code de modèle ou une macro coupable n'est jamais coupée (`src/features/lorebase/lorebase-jev-parts-core.js:22-30,48-137`).

**Budget, tailles et délais.**

- Lore budget : 4 000 par défaut, 1 000–12 000 ; il est réduit par le budget de scène calculé pour la réponse (`src/features/lorebase/lorebase-reply.js:370,372-375`, `src/features/lorebase/lorebase-reply-core.js:41-46`).
- `withinLoreBudget` garde toujours le premier pick, puis s'arrête au premier dépassement pour les modes Jev ; en High Accuracy il saute l'entrée trop grosse et essaie la suivante (`src/features/lorebase/lorebase-reply-core.js:208-237`).
- Une entrée au moins aussi grosse que tout le budget World Info de SillyTavern est « oversized » et ne consomme pas de budget, sauf `ignoreBudget` (`src/features/lorebase/lorebase-reply-core.js:262-278`).
- Pick High Accuracy : `maxTokens = 1500 + 8000` (marge de réflexion) et effort `low` (`src/features/lorebase/lorebase-reply-core.js:22-26`).
- Délai d'un appel : 30 s par défaut (5–300 s) ; le run complet reçoit en plus le Retrieval timeout (`src/features/lorebase/lorebase-reply.js:132-139`, `src/features/lorebase/lorebase-reply-core.js:66-68,202-205`, `src/index.js:297`).

### 8.4.4 Clés et descriptions

- Un seul appel par entrée écrit `{"keys":[...],"description":"..."}` : jusqu'à `max(6, tokens/150)` clés, dans la langue de l'entrée, et une description d'une ligne de 20 mots au plus (`src/features/lorebase/lorebase-keys-core.js:14-16,96-116`).
- La lecture impose une liste de chaînes et une description ; elle rejette au-delà de 2 000 caractères et déduplique les clés (`src/features/lorebase/lorebase-keys-core.js:119-147`).
- Réglages : 3 essais, délai 90 s, `maxTokens = 3000 + 8000`, 6 entrées à la fois par défaut (1–8) (`src/features/lorebase/lorebase-keys-core.js:18-26,42-55`).
- Les clés sont **stockées dans Qdrant** avec titre et description ; chaque écriture remplace l'enregistrement entier (`src/features/lorebase/lorebase-keys.js:1-18`).
- Rien ne réécrit les clés tout seul ; l'utilisateur lance *Regenerate keys*, ou Entity-Lore le fait pour ses entrées modifiées (`src/features/lorebase/lorebase-keys.js:15-16`, `src/features/entity-lore/entity-lore.js:1295-1313`).
- L'éditeur d'entrée du Database Browser écrit titre et texte dans le lorebook **à la demande**, puis les vecteurs (`src/features/lorebase/lorebase-entry-editor.js:1-5,72`).

### 8.4.5 Réutilisation, épingles, report et échec

- **Réutilisation** : un swipe, une régénération ou une continuation dont la scène, les livres, les clés, les descriptions, l'Accuracy, le budget, le Pick limit, les modèles et les réglages scalaires sont identiques réutilise le pick précédent, sans embedding ni appel, pendant 5 minutes au plus ; un pick en échec n'est jamais conservé (`src/features/lorebase/lorebase-pick-reuse.js:5-17,53-78`). Option `lorebase_reuse_pick_on_swipe` (on par défaut, `src/index.js:299`).
- **Épingles** : une entrée épinglée dans le chat est envoyée à chaque réponse, en premier et entière, dans le budget ; elle est stockée dans `vectfox_lorebase_pins` (`src/features/lorebase/lorebase-pins.js:1-12`, `src/features/lorebase/lorebase-extras-core.js:123-145`).
- **Report (Carry over)** : les entrées envoyées par les dernières réponses peuvent continuer d'être envoyées, après le pick, pendant 0 à 5 réponses ; le record est pris dans `vectfox_lorebase_recent` et vérifié par empreinte du chat ; sur un mode Jev, une note < 0,10 du tour stoppe le report (`src/features/lorebase/lorebase-carry.js:1-15,38-56`, `src/features/lorebase/lorebase-extras-core.js:102-145,268-274`). Option off par défaut (`src/index.js:302`).
- **Échec** : un pick qui échoue laisse la réponse sans les entrées sélectionnées, mais avec les épingles ; l'utilisateur reçoit un toast et peut régénérer (`src/features/lorebase/lorebase-reply-core.js:429-447`, `src/features/lorebase/lorebase-reply.js:573-611`). Un refus du filtre d'entrée de Google mentionne le profil à changer (`src/features/lorebase/lorebase-jev.js:94-107`, `src/features/lorebase/lorebase-reply-core.js:449-464`).

### 8.4.6 Livraison dans le prompt

- Au scan World Info, LoreBase copie les entrées dans la structure du scan, **efface leurs clés** pour que le scan par mots-clés ne les active pas, puis transforme chaque pick en entrée sans clé, constante, ordonnée juste avant la fin, avec son texte dans un bloc `<VectLorebook>` et une balise au nom du titre (`src/features/lorebase/lorebase-delivery-core.js:1-13,116-125,151-203`).
- Un pick en parties n'envoie que les parties choisies (`src/features/lorebase/lorebase-delivery-core.js:103-114`).
- SillyTavern juge d'abord ses propres entrées, puis les picks dans une boucle séparée ; le pick le plus nécessaire part même si le budget World Info l'a coupé, les autres sont coupés et signalés (`src/features/lorebase/lorebase-delivery-core.js:300-366`).
- Les listeners d'armement sont placés en dernier, après ceux des autres extensions (`src/features/lorebase/lorebase-delivery.js:66-77,301-308`).
- L'option `eventbase_compress_lore` peut remplacer, dans la copie sortante seulement, une copie exacte d'une entrée par une référence `[See VectLorebook: <titre>]` (`src/index.js:1016-1017`, `src/shared/context-report.js:232-260`, `tests/lore-compression.test.js:13-27`).

### 8.4.7 Écritures, interface, réglages

| Écriture | Support | Référence |
|---|---|---|
| Sélections, verrous chat/personnage, entrées « vues » | `extension_settings.vecttauri.lorebase_books` | `src/features/lorebase/lorebase-books.js:32-49` |
| Clés et descriptions | Qdrant via les routes Similharity | `src/features/lorebase/lorebase-keys.js:1-18`, `src/features/lorebase/lorebase-routes.js:14-40` |
| Vecteurs (un point par partie d'entrée) | Qdrant | `src/features/lorebase/lorebase-storage.js:1-25`, `src/features/lorebase/lorebase-vectors-core.js:1-16` |
| Livres ajoutés au chat, épingles, report | Métadonnées du chat | `src/features/lorebase/lorebase-chat-books.js:37-53`, `src/features/lorebase/lorebase-pins.js:7-12`, `src/features/lorebase/lorebase-carry.js:14-15` |
| Titre/texte d'une entrée (à la demande) | Lorebook SillyTavern | `src/features/lorebase/lorebase-entry-editor.js:1-5,72` |

**Interface.**

- Onglets WorldInfo : **Main** (cartes *LoreBase books*, *LoreBase model*), **Entity-Lore**, **Living lorebook**, **LoreBase tester** (tester + banc) (`src/features/settings-panel/worldinfo-page-markup.js:328-343`).
- *Choose entries* : livre, filtres, catégories, **Tick suggested** (heuristique locale sans LLM : `src/features/lorebase/lorebase-selection-core.js:103-117`, `src/features/lorebase/lorebase-selection-markup.js:195`), éditeur de clés/description, sélections multiples, verrous ; décrit par le README (`README.md:733-747`).
- Tester : conserve les **20 derniers** rapports de la session, tous chats confondus ; l'affichage filtre ceux du chat ouvert, avec picks, bulletins, budgets et comparaison aux clés seules (`src/features/lorebase/lorebase-tester.js:24,66-69,86-113,220-250`) ; *Try a pick* lance un pick sans réponse (`src/features/lorebase/lorebase-reply.js:670-686`).

**Réglages principaux** : `lorebase_accuracy` (`fast`), `lorebase_jev_connection_profile_id`, `lorebase_pick_limit` (6), `lorebase_lore_budget_tokens` (4 000), `lorebase_timeout_ms` (30 000), puis `lorebase_reuse_pick_on_swipe` (on), `lorebase_jev_descriptions` (off), `lorebase_jev_scene_keys` (off), `lorebase_carry_replies` (0), `lorebase_second_look` (off), `lorebase_key_calls_at_once` (6) (`src/index.js:290-304` ; libellés et aides dans `src/features/settings-panel/worldinfo-page-markup.js:87-170`).

### 8.4.8 Banc d'essai

- **Accès** : onglet **LoreBase tester** (`src/features/settings-panel/worldinfo-page-markup.js:341-343`).
- **Propose labels** : demande confirmation (appels payants), puis, pour chaque scène (20 par défaut, 50 au plus), réunit les candidats trouvés par les clés, les picks secs de Jev et de High Accuracy, et un jugement du modèle LoreBase ; sortie `{"verdicts":[{"number":1,"needed":true,"why":"…"}]}`, plafond 2 000 tokens, effort `low` (`src/features/settings-panel/lorebase-bench-card.js:1-4`, `src/features/lorebase/lorebase-bench-runner.js:91-180`, `src/features/lorebase/lorebase-bench-judge.js:12-24`, `src/features/lorebase/lorebase-bench-judge-core.js:9-16`).
- **Étiquettes** : restent dans la carte jusqu'au rechargement ; l'export de fichier les conserve (`src/features/settings-panel/lorebase-bench-card.js:1-8`).
- **Run** : rejoue le jeu sur le profil A (réglages courants) puis, avec overrides, le profil B, en pick sec. Score : *recall* des faits (un groupe est trouvé si l'une de ses entrées part), *precision* sur les entrées envoyées, **F2 = 5PR/(4P+R)** ; un pick en échec compte comme rien envoyé (`src/features/lorebase/lorebase-bench-core.js:269-313,339-350`, `src/features/lorebase/lorebase-bench-runner.js:208-315`).
- **Tune** : balaie 3 budgets et, en High Accuracy, 3 Pick limits, sans changer les réglages (`src/features/lorebase/lorebase-bench-tune-core.js:16-40`, `src/features/lorebase/lorebase-bench-runner.js:327-385`) ; refuse Accurate and Fast [Jev] car une partie ne se rejoue pas par entiers (`src/features/lorebase/lorebase-bench-runner.js:329`, `src/features/lorebase/lorebase-bench-tune-core.js:16`).
- **Labels du tester** : *Label for the bench* enregistre une scène issue du tester dans les métadonnées du chat, avec plafonds (100 scènes, 50 entrées, 256 Kio) (`src/features/lorebase/lorebase-bench-labels.js:1-30`, `src/features/lorebase/lorebase-bench-labels-core.js:1-13`).
- **Réécritures** : les entrées ratées dans ≥ 2 scènes peuvent recevoir une proposition de nouvelles clés, ≤ 5 entrées, sans écriture avant *Save* (`src/features/lorebase/lorebase-bench-rewrite-core.js:11-40`).
- **Pas d'écriture** : le banc ne répond pas, ne garde ni ne réutilise de pick, ne touche pas au tester et n'écrit ni clé, ni vecteur, ni réglage (`src/features/lorebase/lorebase-bench-runner.js:5-8`).

### 8.4.9 Limites et tests de LoreBase

- La sélection de Jev au-delà de 100 entrées dépend d'une recherche vectorielle ; une entrée sans clés/vecteurs est muette ; en cas d'échec, la réponse part sans les entrées sélectionnées (hors épingles) ; Jev ne voit jamais le texte des entrées ; le tester conserve 20 rapports de session, tous chats confondus ; l'affichage filtre le chat courant.
- Tests de référence : prompts et tri (`tests/lorebase-jev-core.test.js:92,103,129,186`, `tests/lorebase-pick.test.js:45,116,148`), budget (`tests/lorebase-reply-core.test.js:143,159,168`), livraison (`tests/lorebase-delivery-core.test.js:136,165`), réutilisation et épingles (`tests/lorebase-reply.test.js:300,404,434`), banc (`tests/lorebase-bench-core.test.js:150,161,210`).

## 8.5 Entity-Lore : écrire les fiches de personnages

**But et prérequis.**

- Entity-Lore écrit une entrée de lorebook pour chaque personnage nommé que StoryArc compte assez souvent, dans le livre propre au chat `VectFox NPCs - <chat>`, puis la rattrape ou la réécrit (`src/features/entity-lore/index.js:1-8`, `src/features/entity-lore/entity-lore-core.js:970-972`).
- Elle exige son interrupteur, **StoryArc actif**, LoreBase actif et le modèle LoreBase résolu ; `entityLoreBlocker` rend le premier manque et où le corriger (`src/features/entity-lore/entity-lore-core.js:186-232`).
- Défauts : interrupteur off, entrée pour la persona **on**, Write at 10 (3–50), Catch up every 30 (10–100), Max tokens 14 000 (2 000–32 000) (`src/index.js:306-312`).
- Les entrées sont exprimées en événements EventBase ; les noms fusionnés sur l'onglet Entity de StoryArc comptent comme un seul (`src/features/entity-lore/entity-lore.js:663-686`).

**Déclencheurs.**

- Après un run EventBase qui a **ajouté des événements** à la collection en usage : jusqu'à **5 entrées** ; un run qui se termine pendant un run Entity-Lore en déclenche un second à la fin (`src/features/entity-lore/entity-lore.js:202-212`, `src/features/entity-lore/entity-lore-core.js:61`).
- *Run now* écrit toutes les entrées dues après confirmation ; les boutons de ligne écrivent, rattrapent ou réécrivent une entrée (`src/features/entity-lore/entity-lore.js:224-238,287-317`).

**États et exclusions.**

- États d'une ligne : `waiting`, `due`, `written`, `catch_up_due`, `rewrite_due`, `edited_by_user`, `deleted_by_user`, `not_named`, `same_as`, `in_lorebook`, `excluded`, `locked` ; une entrée écrite devient due au rattrapage à `writtenAtEvents + catchUpEvery` (`src/features/entity-lore/entity-lore-core.js:99-112,787-840`).
- Sont exclus le personnage du chat, la persona (sauf option), les noms déjà portés par une entrée d'un autre livre, et la description de la fiche ; les noms masqués sur l'onglet Entity de StoryArc sont ignorés (`src/features/entity-lore/entity-lore.js:714-742`, `src/features/entity-lore/entity-lore-core.js:690-723`).
- Comptage : pour un nom non fusionné, il se fait sur le tag `characters` des événements ; pour une entité fusionnée, ce sont les événements dont le texte contient l'un des noms (`src/features/eventbase/story-arc-entity-core.js:329-359`).

**Vérification des noms.**

- Un premier appel passe en revue tous les noms dus, avec le nombre d'événements et un événement ; réponse `{"names":[{"name","answer":"named"|"not_named"|"same_as","same_as"}]}` (`src/features/entity-lore/entity-lore-prompts.js:54-115`).
- Un second appel (si des noms sont `named` et que d'autres livres ont des clés) montre les titres et les clés des entrées déjà écrites pour reconnaître un nom écrit autrement (`src/features/entity-lore/entity-lore.js:885-932`, `src/features/entity-lore/entity-lore-prompts.js:68-70`).
- Un `named` déclenche l'écriture ; un `same_as` vers une entrée d'un autre livre la relie et ajoute le nom dans ses clés (LoreBase), sans créer de doublon ; un nom sans réponse reste dû (`src/features/entity-lore/entity-lore.js:904-931`).
- Les noms que l'utilisateur a nommés manuellement (*Allow again*) ne passent plus par la vérification (`src/features/entity-lore/entity-lore-core.js:358-360,581-610`).

**Rédaction.**

- Le prompt demande cinq sections exactement balisées — `[Identity]`, `[Personality]`, `[Background]`, `[Key events]`, `[Relationships]` —, 600 mots au plus, 15 lignes de faits clés au plus, à partir des événements de la collection (ou des notes de tranches), dans la langue de l'histoire (`src/features/entity-lore/entity-lore-prompts.js:35-52,198-240`).
- Une entrée existante est relue pour un rattrapage ou une réécriture, afin de conserver ce qui reste vrai et de reprendre les événements clés (`src/features/entity-lore/entity-lore-prompts.js:226-238`).
- Au-delà de 30 000 tokens d'événements, des appels de notes par tranche précèdent l'entrée (`src/features/entity-lore/entity-lore-core.js:63`, `src/features/entity-lore/entity-lore.js:1159-1178`, `src/features/entity-lore/entity-lore-prompts.js:249-266`).
- La réponse n'est acceptée que si elle contient au moins **3 des 5** titres et au moins 100 caractères (`src/features/entity-lore/entity-lore-prompts.js:283-301`).
- Côté modèle : noms vérifiés à effort `low`, entrées à l'effort par défaut, au plus 3 entrées à la fois ; délai par appel 180 s au plafond par défaut, jusqu'à 411 s au-delà (`src/features/entity-lore/entity-lore.js:108-113`, `src/features/entity-lore/entity-lore-core.js:181-183`).

**Écritures.**

- Une nouvelle entrée est créée par `createLorebookEntry` dans le livre du chat ; le livre est créé et rattaché au chat si besoin ; l'entrée est ajoutée à la sélection LoreBase en usage, et le record `entityLore` est sauvé dans les métadonnées de collection (`src/features/entity-lore/entity-lore.js:1192-1210,1211-1220,1229-1250,1285-1287`).
- Une mise à jour vérifie que l'entrée est toujours celle du personnage et que son contenu n'a pas changé pendant l'appel, puis sauvegarde les clés (nom + autres noms + clés existantes) et les vecteurs par `saveEntryWithVectors` (`src/features/entity-lore/entity-lore.js:1252-1284`, `src/features/entity-lore/entity-lore-core.js:894-918`).
- En fin de run, LoreBase écrit les clés/vecteurs manquants du livre et régénère les clés des entrées modifiées (`src/features/entity-lore/entity-lore.js:1295-1313`).
- Un utilisateur qui modifie une entrée à la main la fige (`edited_by_user`) ; une réécriture n'est possible que par *Rewrite anyway* / *Catch up anyway* (`src/features/entity-lore/entity-lore-core.js:787-840`, `tests/entity-lore.test.js:684`).
- Fusions/scissions : une fusion ajoute les noms aux clés et rend l'entrée due ; une scission retire le nom et demande s'il faut réécrire (`src/features/entity-lore/entity-lore.js:556-638`).

**Interface.**

Carte Entity-Lore de l'onglet WorldInfo : interrupteur, option persona, Write at, Catch up every, **Max tokens** en vue Advanced, *Run now*, liste des personnages avec états et actions (`src/features/settings-panel/worldinfo-page-markup.js:229-265`). Le README décrit le reste (Allow/Disallow, masqués, sélection, `README.md:782-806`).

**Limites et tests.**

- Automatique plafonné à 5 entrées ; une entrée peut échouer sans bloquer les autres ; un refus de modèle peut arrêter le run ; la vérification des noms peut coûter deux appels ; la persona par défaut reçoit une entrée.
- Tests : déclenchement, 5 entrées, exclusions, persona, mises à jour (`tests/entity-lore.test.js:264,343,396,542,559`, `tests/entity-lore-prompts.test.js:226,260,273`, `tests/entity-lore-core.test.js:251`).

## 8.6 Living Lore : corriger les entrées existantes

**Ce qui est suivi.**

- Toute entrée activée d'un livre chargé par le chat, sauf le livre propre d'Entity-Lore (`src/features/living-lore/living-lore.js:132-143`).
- Sont laissées de côté : les entrées sans texte, celles qui ressemblent à la persona (sauf option), et celles qui contiennent du code de modèle (`src/features/living-lore/living-lore-core.js:147-151`, `src/shared/living-lore.js:30-41`).
- Noms qui désignent une entrée : titre nu et clés simples d'au moins 3 caractères (2 pour les écritures sans espaces) ; clés en forme d'expression régulière ignorées (`src/features/living-lore/living-lore-core.js:28-30,99-104`).
- Un événement « nomme » une entrée s'il en contient un nom comme mot dans son texte ou ses tags, en ignorant les événements `belief`/`report` (rumeurs, croyances) (`src/features/living-lore/living-lore-core.js:39-45,120-133`). Les noms fusionnés par StoryArc comptent ensemble (`src/features/living-lore/living-lore.js:145-157`).
- Une entrée devient due après **Check every** nouveaux événements (10 par défaut, 3–50) ; une mort, une trahison ou un changement de faction la rend due immédiatement (`src/features/living-lore/living-lore-core.js:14-16,41-44,163-168`).

**Déclencheurs.**

- Après chaque run EventBase qui ajoute des événements : jusqu'à **5 entrées** ; un second run suit si un autre run EventBase se termine pendant le premier (`src/features/living-lore/living-lore.js:219-232,254-280`).
- *Check now* vérifie toutes les entrées ayant un nouvel événement après confirmation du nombre d'appels (`src/features/living-lore/living-lore.js:234-252`).
- Supprimer ou corriger un événement stocké rejoue, après 300 ms, le marquage des mises à jour qui s'appuyaient dessus (`src/features/living-lore/living-lore.js:193-211`, `src/index.js:121-125`).

**Prompt de réécriture.**

- Le modèle reçoit le titre, le corps de l'entrée, les événements nouveaux numérotés et, si nécessaire, les événements plus anciens, les noms fusionnés et les valeurs de `{{user}}`/`{{char}}` ; il doit répondre `{"edits":[{"find":"…","replace":"…","events":[1],"why":"…"}]}` (`src/features/living-lore/living-lore-prompts.js:27-70`).
- Consignes : n'éditer que ce qui est faux ou manque durablement ; ne pas raconter les événements ni écrire ce qui n'est que passager ; exiger un `find` unique et des événements cités ; `maxCharacters` borne la longueur finale (`src/features/living-lore/living-lore-prompts.js:53-67`).
- Lecture : retire les blocs de raisonnement et prend la dernière liste JSON valide, rejette un brouillon coupé (`src/features/living-lore/living-lore-prompts.js:124-147`).
- `applyEdits` refuse toute édition si un `find` n'apparaît pas exactement une fois, si elle cite un événement non montré, si elle introduit du code/une ligne `@@`, si deux éditions se chevauchent, si le texte est vidé ou si le résultat dépasse `max(2×longueur, longueur+1500)` ; une seule édition refusée refuse toute la réponse (`src/features/living-lore/living-lore-core.js:258-299`, `src/features/living-lore/living-lore-core.js:36-37,52-53`).

**Jev (facultatif).**

- Avant l'écriture : une question par événement et une globale demandent si les événements rendent l'entrée fausse ou lui font manquer un fait durable ; une note > 0,25 déclenche l'appel ; un événement décisif force l'appel (`src/features/living-lore/living-lore-jev-core.js:9-37`, `src/features/living-lore/living-lore.js:435-449`).
- Après l'écriture : chaque changement doit être prouvé (≥ 0,50) sans perdre de fait vrai (note de perte ≤ 0,50) ; une ligne ajoutée refusée est retirée seule, mais un remplacement/correctif refusé annule toute la réponse (`src/features/living-lore/living-lore-jev-core.js:39-78`).
- Un échec de Jev laisse l'entrée non modifiée ; au-delà de 3 échecs Jev par run, le run s'arrête ; un refus du filtre Google fait continuer l'entrée sans Jev (`src/features/living-lore/living-lore.js:57-60,304-329`).
- Comptage : au plus **3 appels par entrée**, dont 2 à Jev, et **5 entrées** par run automatique ; 3 entrées en parallèle, délai 180 s, 30 000 tokens d'événements par appel, sortie 3 000 + 8 000 tokens à effort `low` (`src/features/living-lore/living-lore.js:50-60,287-302`).
- Sans Jev, le modèle LoreBase décide seul (`src/features/living-lore/living-lore.js:111-115`).

**Décision et preuve.**

- Chaque version retient les événements cités dans `evidence` ; si l'un d'eux est supprimé ou modifié, la version est marquée `isUnfounded` et n'est plus envoyée, sans être supprimée de l'historique (`src/features/living-lore/living-lore-core.js:320-346`, `src/shared/living-lore-core.js:16-25`).
- Une entrée dont l'auteur a modifié le texte d'origine est envoyée telle quelle et relue depuis le début ; une version dont le message d'ancrage n'existe plus n'est pas envoyée, et le texte précédent reprend (`src/features/living-lore/living-lore-core.js:141-145,303-310,332-346`).
- Les 6 dernières versions sont gardées ; les lectures suivent la branche (`src/features/living-lore/living-lore-core.js:24-26`).

**Écritures.**

- Le record vit dans les métadonnées du chat sous `vecttauri_living_lore` (`src/shared/living-lore-core.js:28-30`, `src/shared/living-lore.js:17-21`).
- Le lorebook, ses clés et ses vecteurs ne changent jamais (`src/features/living-lore/living-lore-scan.js:1-4`).
- À chaque scan, `setLivingTexts` remplace uniquement le texte des entrées concernées, avant le scan SillyTavern ; LoreBase lit ensuite ce texte vivant pour mesurer et envoyer ses picks (`src/features/living-lore/living-lore-scan.js:20-43`, `src/features/lorebase/lorebase-reply.js:238-243`).
- *Ask before each update* (off par défaut) transforme chaque changement en proposition à accepter ou rejeter ; *Undo* revient à la version précédente ; *Lock* fige l'entrée (`src/index.js:314-317`, `src/features/living-lore/living-lore.js:476-555`).

**Interface et essai.**

- Carte Living lorebook : interrupteur, *Ask before each update*, *Also follow entries about your persona*, Check every, *Check now*, liste des entrées de ce chat, *Try Jev* (`src/features/settings-panel/worldinfo-page-markup.js:292-323`).
- *Try Jev* envoie 17 cas inventés, après confirmation du nombre de requêtes, ne lit ni n'écrit aucun chat (`src/features/living-lore/living-lore-trial.js:1-73`, `src/features/living-lore/living-lore-trial-core.js:20-87`) ; le compte « 17 cas » du README est exact (`README.md:820`). Le détail des requêtes et réponses est dans `trialRequests` et `answersOf` (`src/features/living-lore/living-lore-trial-core.js:96-123`).

**Limites et tests.**

- Aucune création d'entrée ; seuls des passages uniques sont éditables ; croissance bornée ; une entrée sans événement « nommant » ne bouge pas ; le lien nom ↔ entrée est heuristique (titre/clés) ; Jev reste un modèle de décision, pas une source de faits ; les marqueurs `belief`/`report` dépendent d'EventBase (section EventBase).
- Tests : proposition/applications, maximum cinq, persona/code ignorés, texte vivant dans le scan, seuils Jev (`tests/living-lore.test.js:94,107,144,204`, `tests/living-lore-scan.test.js:74,79`, `tests/living-lore-jev-core.test.js:79,100`).

## 8.7 StoryArc : graphe narratif, routage et recherche chronologique

**Activation.**

- StoryArc n'agit que si `story_arc_mode_enabled` et que le backend est Qdrant (`src/features/eventbase/story-arc-core.js:165-167`) ; une isolation de branche stricte court-circuite StoryArc dans la recherche (`src/features/eventbase/agentic-retrieval.js:100`).
- Défauts : auto-link on, modèle de liens `openai/gpt-6-luna` sur profil, Block size 0,5, Max tokens 9 000, Events at once 3, suggestions de fusion on (`src/index.js:494-502`).
- Le modèle de liens sert aussi au routeur, au *thread pick* et au *cut* (`README.md:870-871`, `src/features/eventbase/agentic-retrieval.js:650-680`).

**Liens entre événements.**

- Après un run EventBase, chaque nouvel événement est relié aux événements antérieurs par un appel LLM par **lot de 5** ; la décision est un JSON `{"links":[{"id":"E3","type":"continues","thread":"…"}]}` ou un tableau `results` pour plusieurs événements (`src/features/eventbase/story-arc-links-core.js:35-50`, `src/features/eventbase/story-arc-links.js:262-289`, `src/features/eventbase/eventbase-workflow.js:1509-1519`).
- Types : `continues`, `caused_by`, `reveals` ; au plus 3 liens par événement ; candidats : les **10** événements antérieurs les plus proches par vecteur stocké et les **3** juste avant, sans doublons (`src/features/eventbase/story-arc-links-core.js:23-33,53-55,266-277`, `src/features/eventbase/story-arc-links.js:533-537`).
- Appel tenté deux fois au plus (sauf erreur non réessayable) ; un lot raté est rejoué événement par événement ; 10 échecs consécutifs arrêtent la passe (`src/features/eventbase/story-arc-links.js:83-86,319-338,390-405`).
- Les liens sont stockés dans le champ `story_links` du point Qdrant, jamais dans les événements d'un lorebook (`src/features/eventbase/story-arc-links.js:290-299`).
- **Quand les liens sont décidés** : les recettes n'utilisent les liens que si au moins 90 % des événements sont décidés et qu'au moins un lien existe (`src/features/eventbase/story-arc-links-core.js:65-66,173-193`). Avec Auto-link actif, les nouveaux événements sont reliés en arrière-plan (différés pendant une génération) ; un arriéré de plus de 50 événements non décidés lance une passe ouverte avec coût estimé et Stop (`src/features/eventbase/story-arc-links.js:768-885,892-953`). Auto-link désactivé : les nouveaux événements attendent *Regenerate links* tant que la collection n'a pas eu de passe utilisable ; la première passe lancée depuis la page montre son coût (`src/features/eventbase/story-arc-links.js:805-818,927-953`, `src/features/settings-panel/settings-panel.js:207`).

**Entités, fusions, scissions.**

- L'onglet Entity compte les personnes à partir du tag `characters` des événements ; les événements marqués `title` sont exclus des personnes (`src/features/eventbase/story-arc-entity-core.js:20-28,329-359`).
- Fusionner ou scinder ne réécrit ni événement ni vecteur : les correspondances sont stockées dans les métadonnées de collection (`storyEntityMerges`, `storyEntityHiddenNames`, `storyEntityDismissedMerges`) et appliquées à la lecture (`src/features/eventbase/story-arc-entity-core.js:5-14`, `src/features/eventbase/story-arc-entities.js:23-84`).
- Suggestions de fusion après un run : **règle de mots** (un nom dont chaque partie est une partie d'un seul nom plus long), sans LLM, au plus 5 paires ; l'utilisateur fusionne, refuse pour de bon ou reporte (`src/features/eventbase/story-arc-merge-suggestions-core.js:1-18,34-70`, `src/features/eventbase/story-arc-merge-suggestions.js:78-112`, `src/index.js:115`).
- Les fusions/scissions sont annoncées à Entity-Lore (`src/index.js:127-128`).

**Routage et retrieval.**

- Avant la réponse, un routeur renvoie une **forme** (`scene`, `first_time`, `chain`, `why`, `current`, `bigger_plot`, `last_time`) et un **sujet**, JSON `{"shape":"scene","subject":""}` ; la scène est le message utilisateur routé et les 2 tours récents (`src/features/eventbase/story-arc-core.js:44-52,169-208`).
- Le routeur tourne en parallèle de la pré-recherche EventBase ; un échec ou une forme inconnue fait garder la recherche normale (`src/features/eventbase/agentic-retrieval.js:122-199,619-640`, `src/features/eventbase/agentic-retrieval.js:100-107`).
- Une forme `scene` est un « tour ordinaire » : bloc de chaîne sans *thread pick*, coupe par règle fixe, aucun appel LLM après le routeur (`src/features/eventbase/story-arc-core.js:9-15,65-80`).
- Pour les autres formes, la recette choisit des événements à partir d'un pool de 200 résultats hybrides, des 10 meilleurs, des liens et du sujet ; `first_time`/`last_time` partent des premiers/derniers événements du sujet (≤ 5), `current` des 10 plus récents, `why` remonte `caused_by`/`continues`, `bigger_plot` et `chain` parcourent les liens ; le calcul est `blockSize = round(blockScale × √(nombre d'événements))` ; les lignes valent `clamp(round(blockSize × 4/3), 10, 40)` et les sièges `clamp(round(blockSize × 2,5), 40, 100)` (`src/features/eventbase/story-arc-core.js:112-158,419-497`).
- Le *thread pick* (formes `chain`, `why`, `bigger_plot`) lit le nom de chaque fil et peut en choisir jusqu'à 30, même sans mot commun avec la question ; le *cut* (blocs plus longs que le nombre de lignes) choisit les lignes qui répondent le mieux (`src/features/eventbase/story-arc-core.js:219-231,264-267,502-570`, `src/features/eventbase/agentic-retrieval.js:686-740`).
- Le bloc StoryArc remplace la pré-recherche quand il est jugé utile ; sinon la recherche EventBase normale est conservée (`src/features/eventbase/agentic-retrieval.js:138-177`).

**Story web.**

La requête de l'onglet LinkGraph fait une recherche vectorielle puis une promenade dans les liens, sans aucun LLM ; l'interface l'écrit explicitement (`src/features/eventbase/story-arc-retrieval.js:405-433`, `src/features/eventbase/story-arc-page.js:276-299`). L'onglet Entity et la ligne de couverture des liens complètent l'interface (`src/features/eventbase/story-arc-page-markup.js:79-95`, `src/features/eventbase/story-arc-page.js:70-80`).

**Écritures, interface, limites.**

- Écritures : `story_links` sur les points Qdrant ; métadonnées de collection pour fusions/masquages/suggestions refusées ; aucun lorebook.
- Interface : page StoryArc, onglets Main/LinkGraph/Entity, réglages Mode, Auto-link, Events at once, Block size, Max tokens, provider/modèle (`src/features/eventbase/story-arc-page-markup.js:79-95,193-235`).
- Limites : Qdrant obligatoire ; un lien coûte un appel par lot et les passes initiales sont payantes ; une collection non liée à ≥ 90 % ne sert pas des liens ; le routeur génère un appel par message même pour un tour ordinaire ; les fusions et suggestions sont déterministes et ne trouvent pas les surnoms ; la qualité réelle de la récupération n'est pas mesurée par ces tests.
- Tests : `tests/story-arc-core.test.js:36,71`, `tests/story-arc-links-core.test.js:84,102`, `tests/story-arc-links.test.js:232,255,283`, `tests/story-arc-retrieval.test.js:211`, `tests/story-arc-merge-suggestions-core.test.js:11,21`.

**Compression des vieux événements StoryArc.** L'option **Compress older StoryArc events** (`eventbase_arc_compression`, désactivée par défaut) allège le bloc au moment de l'injection : après 100 messages, les détails séparés de lieu et de date sont retirés ; après 500 messages, la cause est aussi omise, sauf pour les recherches de cause (`why`) ou de chaîne (`chain`). Les événements d'importance ≥ 8, ceux portant un fil, un public enregistré ou des fenêtres invérifiables gardent leurs détails ; résumés, résultats et positions restent. Aucun événement stocké n'est réécrit (`src/shared/eventbase-injection-core.js:587-633` ; `src/features/eventbase/eventbase-memory-block.js:190-195` ; `README.md:579`).

## 8.8 Reply Lore : voir ce que la réponse a reçu

- **Pas d'IA** : Reply Lore observe le scan World Info d'une réponse. L'écoute démarre à `GENERATION_AFTER_COMMANDS` (hors dry-run), pour une génération de réponse au sens de `isReplyGeneration` (normale, swipe, régénération, continuation ou quiet-to-loud) ; une génération silencieuse ou un dry-run ne remplace rien (`src/features/reply-lore/reply-lore.js:42-59`).
- Au `WORLD_INFO_ACTIVATED`, il regroupe les entrées activées par livre, dans l'ordre du scan ; il distingue les picks LoreBase (`source: 'lorebase'`, avec la note de Jev et les parties envoyées) des entrées de SillyTavern (`source: 'sillytavern'`, avec le mot-clé, la règle ou la boucle qui les a déclenchées) (`src/features/reply-lore/reply-lore-core.js:1-43`, `src/features/reply-lore/reply-lore.js:24-34`).
- **Portée** : liste en mémoire de page uniquement ; un rechargement ou un changement de chat la vide ; une génération sans activation laisse une liste vide (`src/features/reply-lore/reply-lore.js:1-8,19-22,56-59`).
- **Interface** : ligne **Last reply's lore** du menu baguette (`README.md:984`, `src/features/settings-panel/wand-menu.js:38`).
- Tests : `tests/reply-lore-core.test.js:19,39`, `tests/reply-lore.test.js:78,87,101,121,156`.

## 8.9 Récapitulatifs et mémoire : lire sans appeler de modèle

**« Where were we? »**

- S'ouvre depuis le menu baguette et lit la collection en usage : **10 derniers** événements vérifiés (ordre chronologique), **fils encore ouverts** (12 au plus) et, si Story State est actif et hors isolation stricte, la note de situation courante (`src/features/recap/recap-dialog.js:85-113`, `src/features/recap/recap-core.js:1-45`).
- Chaque événement s'ouvre vers ses messages sources ; aucun appel modèle et aucune écriture (`src/features/recap/recap-dialog.js:1-4,31-58`).
- Les événements qui ne correspondent plus aux messages sont comptés et signalés (`src/features/recap/recap-dialog.js:61-70,98`).
- Tests : `tests/recap-core.test.js:12,17,36`, `tests/recap-dialog.test.js:61,79,104,144`.

**Reçu « N memories used »**

- Après le rendu d'un message de réponse, il lit la trace de récupération finalisée et affiche le nombre d'événements injectés ; cliquer ouvre *Last retrieval* (`src/features/recap/memory-receipt.js:103-124`).
- Il n'est pas écrit dans le chat ni dans le prompt, disparaît au rechargement, au changement de chat et au swipe, et n'apparaît pas sous un message média ou vide (`src/features/recap/memory-receipt.js:1-5,127-139`).
- Tests : `tests/memory-receipt.test.js:73,103,131,148`.

**Injection du récapitulatif récent (Summarizer Injection)**

- Ce n'est pas un résumé généré au tour de réponse ; c'est l'affichage des N événements EventBase les plus récents (15 par défaut, 1–50), en détail complet ou non (`summarizer_injection_full_detail` on), plafonné par `summarizer_injection_max_chars` (10 000) et par la part de scène (`src/features/eventbase/summarizer-injection.js:54-67,458-530,558-580`, `src/index.js:360-371`).
- Il est vidé si l'isolation stricte ou l'option sont off (`src/features/eventbase/summarizer-injection.js:57`). L'extraction et les résumés d'événements relèvent de la section EventBase ; ici, seule la présentation est déterministe.
- **Where were we?** ne fait pas partie de ce bloc et ne l'invoque pas.

**Limites** : lecture seule, bornes 10/12, dépend de la qualité des événements et de Story State ; le reçu dépend de la trace et disparaît vite ; aucune génération de synthèse n'est faite par ces trois vues.

## 8.10 Text Cleaning : préprocesseur déterministe

- **Rôle** : retire, avant lecture, le balisage, les blocs de raisonnement, les panneaux de jeu MVU, les images et les motifs personnalisés ; un motif intégré ou personnalisé peut aussi remplacer du texte (`src/features/text-cleaning/text-cleaning.js:1-7,54-245`).
- **Préréglage par défaut** : `mvu_game_maker` ; les motifs intégrés actifs sont copiés dans une sélection personnalisable (`src/features/text-cleaning/text-cleaning.js:323-340`). Préréglages : `none`, `basic`, `hidden`, `ai_reasoning`, `all`, `html`, `mvu_game_maker`, `custom` (`src/features/text-cleaning/text-cleaning.js:247-315`).
- **Exécution** : `cleanText` applique les motifs actifs dans l'ordre, puis réduit les blancs (`src/features/text-cleaning/text-cleaning.js:475-490`). `stripReasoningBlocks` retire `<think>`, `<thinking>`, `<thinking_*>` et `<reasoning>` même fermés ou non, avec repli si le texte devient vide ; `stripGameSystemBlocks` retire `<UpdateVariable>`, `<JSONPatch>`, `<combat_log>`, `<reply_cast>` et les images (`src/features/text-cleaning/text-cleaning.js:509-575`).
- **Où c'est utilisé** : extraction EventBase, recherche/routeur et tours récents, scène LoreBase, langue du récit, citations exactes (références en 8.2.3). Le nettoyage ne s'applique pas aux réponses des modèles, sauf le retrait des blocs de raisonnement dans la connexion LoreBase (`src/features/lorebase/lorebase-connection.js:24,184`).
- **Interface** : **Action → Text Cleaning → Edit patterns** (`src/features/settings-panel/action-page-markup.js:84`, `src/features/settings-panel/action-page.js:237`) ; réglages dans `extension_settings.vecttauri.cleaning` (`src/features/text-cleaning/text-cleaning.js:323-349`).
- **Garde-fous** : un motif qui compile mais comporte un retour arrière catastrophique est bloqué à l'exécution et signalé (`src/features/text-cleaning/text-cleaning.js:387-405,450-465`) ; un préréglage inconnu ne nettoie rien et le dit (`src/features/text-cleaning/text-cleaning.js:406-433`).
- **Limites** : pas de compréhension sémantique ; le préréglage MVU par défaut peut retirer des blocs utiles au récit ; les motifs personnalisés ne sont pas appliqués aux sorties LLM ; des motifs utilisateur peuvent modifier le texte envoyé et donc les événements extraits.
- Tests : `tests/text-cleaning.test.js:81,165`.

## 8.11 Tableau de synthèse

| Fonctionnalité | Déclencheur principal | Appels LLM (plafond / défaut) | Juge ou validation | Écrit | Statut |
|---|---|---|---|---|---|
| **LoreBase keys/vectors** | *Generate keys/vectors/all*, activation, entrée modifiée par Entity-Lore | 1 par entrée (+ essais) ; 6 entrées à la fois | Lecture JSON stricte ; clés/description relues | Qdrant (`vf_lorebase_*`), sélections dans les réglages | Confirmé |
| **LoreBase pick** | Réponse (intercepteur) | Jev : 1 (ou 2) ; High Accuracy : 1 (+1 Second look) | Seuils Jev, limite de picks, budget, validation des numéros | Aucune écriture lorebook ; rapports en mémoire ; picks éphémères | Confirmé |
| **Entity-Lore** | Fin de run EventBase ; *Run now* ; fusion/scission | Vérification des noms (1–2) + 1 entrée + notes si longue | 3 headings/5, ≥ 100 caractères, noms/états | Livre `VectFox NPCs - <chat>` ; méta collection `entityLore` ; clés/vecteurs Qdrant | Confirmé |
| **Living Lore** | Fin de run EventBase (≤ 5) ; *Check now* ; suppression/correction | 1 par entrée sans Jev ; ≤ 3 avec Jev (2 Jev) | `find` unique, événements cités, code refusé, taille ; preuve Jev | Méta chat `vecttauri_living_lore` ; jamais le lorebook | Confirmé |
| **StoryArc liens** | Fin de run EventBase (auto), *Regenerate links* | 1 par lot de 5 (défaut 3 en parallèle) | Types autorisés, ≤ 3 liens, couverture ≥ 90 % | `story_links` sur Qdrant | Confirmé |
| **StoryArc routage/recette** | Chaque message (mode actif) | 1 routeur + 0–2 (thread pick, cut) | Forme connue, numéros de lignes valides, plafonds | Aucune (lecture Qdrant) | Confirmé |
| **Reply Lore** | Scan World Info d'une réponse | 0 | — | Mémoire de page | Confirmé |
| **Where were we?** | Menu baguette | 0 | Filtre « rappelable » | Aucune | Confirmé |
| **Reçu mémoire** | Rendu de la réponse | 0 | Trace finalisée | DOM | Confirmé |
| **Summarizer Injection** | Réponse (intercepteur) | 0 (lecture des événements déjà extraits) | Tri, plafonds caractères/scène | Prompt uniquement | Confirmé (génération hors périmètre) |
| **Text Cleaning** | Lecture / lecture de scène | 0 | Regex + garde-fou ReDoS | Réglages `cleaning` | Confirmé |
| **Banc LoreBase** | Boutons *Propose labels*, *Run*, *Tune* | 1 juge par scène + picks secs | Validation des labels, F2 | Fichiers exportés ; labels du tester dans la méta chat | Confirmé (pas de mesure réelle) |

## 8.12 Écarts et nuances par rapport au README

| Affirmation / omission | Code vérifié | Statut |
|---|---|---|
| LoreBase tester : « ce que LoreBase a fait à **chaque réponse de la session** … conservé jusqu'au rechargement » (`README.md:772`) | Seuls les **20 derniers** rapports sont gardés, et seuls ceux du **chat courant** sont affichés (`src/features/lorebase/lorebase-tester.js:24,66-69,112`) | **Écart de borne** (non documenté) |
| « Les entrées notées au-dessus de 0,25 partent entières, meilleures d'abord » (`README.md:761`) | Vrai ; au-delà de 100 entrées, présélection sur 100, plus 20 entrées éventuellement nommées par la scène (`src/features/lorebase/lorebase-jev-core.js:18-24,212-236`) | **À nuancer** : le README ne mentionne pas les 100 ni les options scene keys/descriptions |
| « High Accuracy … lit … les personnages présents dans la scène » (`README.md:747`) | La scène contient le texte ; la consigne demande au modèle de choisir aussi les personnages de la scène ; il n'y a pas de liste de personnages fournie séparément (`src/features/lorebase/lorebase-pick-core.js:37-50`) | **À nuancer** |
| « Seuls les passages devenus faux changent » (`README.md:820`) | Le prompt permet aussi d'ajouter ce qui manque durablement (`src/features/living-lore/living-lore-prompts.js:53-56`) | **À nuancer** |
| « Supprimer ou corriger un événement retire les mises à jour qui le citent » (`README.md:820`) | La mise à jour est conservée dans le record avec `isUnfounded` et n'est plus envoyée ; elle n'est pas effacée (`src/features/living-lore/living-lore-core.js:332-346`, `src/shared/living-lore-core.js:16-25`) | **À nuancer** |
| « Write at : quand ce nombre d'événements le citent » (`README.md:792`) | Le comptage d'un nom non fusionné se fait sur son tag `characters` (hors marque `title`), pas sur toute mention du texte (`src/features/eventbase/story-arc-entity-core.js:178-195,329-359`) | **À nuancer** |
| Précision Fast and Cheap « 0,583 → 0,679, 394 tokens de moins » (`README.md:749`) ; « Testé sur GPT-6 Luna » (`README.md:762`) | Les mécanismes du banc existent, mais ces chiffres ne sont ni dans le code, ni rejoués ici ; aucun appel réel n'a été fait pendant l'audit | **Non vérifié** |
| Comparaison des jetons aux « clés seules » (`README.md:772`) | Les jetons « clés seules » ne sont mesurés que si le scan de la réponse a été conservé ; sinon l'état est indisponible (`src/features/lorebase/lorebase-tester.js:220-250`) | **À nuancer** |
| Omission : pas de mention des options *Jev reads descriptions*, *Scene keys in Jev's pool*, *Reuse picks on swipe*, *Carry over*, *Second look* ni du banc | Ces options sont codées et visibles dans la vue Advanced (`src/index.js:299-303`, `src/features/settings-panel/worldinfo-page-markup.js:125-151`) | **Complément d'information**, pas contradiction |
| « Entity-Lore nécessite StoryArc mode et Use LoreBase » (`README.md:784`) | Exige en plus que le modèle LoreBase soit résolu et que LoreBase soit réellement actif ; Qdrant est nécessaire par ricochet (`src/features/entity-lore/entity-lore-core.js:204-232`) | **Précision** |
| « Une rumeur ne compte pas comme un fait » (`README.md:820`) | Vrai pour Living Lore car les événements `state_basis` = `belief`/`report` sont filtrés ; le marquage dépend d'EventBase (`src/features/living-lore/living-lore-core.js:39-45,120-133`) | **Confirmé sous condition** (documenté dans la doc de la feature) |
| StoryArc : « un petit appel LLM par message » (`README.md:865`) | Vrai pour le routeur ; s'y ajoutent les liens (par lots) et, selon la route, *thread pick* et *cut* (`src/features/eventbase/agentic-retrieval.js:686-740`, `src/features/eventbase/story-arc-links.js:262-289`) | **Confirmé, à lire avec les appels annexes** |

## 8.13 Vérifications exécutées et limites de l'audit

| Vérification | Commande / périmètre | Résultat |
|---|---|---|
| Tests ciblés « lore » | `npx vitest run` sur 23 fichiers : prompts/pick/budget/livraison LoreBase, Entity-Lore, Living Lore (dont scan et essai), StoryArc (core, liens, retrieval), Reply Lore, recap, reçu, text-cleaning | **23 fichiers, 1 257 tests réussis** |
| Tests ciblés « banc, livres, UI » | 14 fichiers : banc (core, runner, judge, labels, rewrite, tune), livres/sélections, extras, tester, réutilisation, suggestions de fusion, liens nouveaux événements | **14 fichiers, 209 tests réussis** |
| Tests ciblés « entités et UI » | 10 fichiers : entités StoryArc, page, sélection, santé, cartes Entity/Living/LoreBase/tester/banc | **10 fichiers, 325 tests réussis** |
| Total ciblé | 47 fichiers | **1 791 tests réussis** |
| Appels réels LLM/Qdrant | Non exécutés | **Non vérifié** |
| Inspection manuelle de l'interface | Aucun clic dans un TauriTavern réel ; lectures de markup et de gestionnaires uniquement | **Non vérifié** (UI décrite d'après le code) |

**Limites de lecture** : un test vert valide le comportement simulé, pas la pertinence éditoriale des sorties ; les prompts sont des contrats de texte maintenus par des tests, pas des mesures de qualité ; les appels « par défaut » sont ceux du code au commit audité, pas les réglages d'un utilisateur existant.

## 8.14 Résumé factuel

- **LoreBase** est un sélecteur d'entrées par LLM au moment de la réponse : trois stratégies (Jev ×2, modèle), budget, *Pick limit*, réutilisation sur swipe, épingles et report. Il n'écrit pas le texte des entrées ; ses écritures assistées par LLM sont les clés et descriptions dans Qdrant.
- **Entity-Lore** rédige et met à jour des fiches de personnages nommés dans un livre propre au chat, après vérification des noms ; maximum 5 entrées par run automatique ; les modifications manuelles sont protégées.
- **Living Lore** corrige les entrées existantes par edits exacts, vérifiés par preuve d'événement et, en option, par Jev ; le résultat reste dans les métadonnées du chat et remplace le texte au scan, sans toucher le lorebook.
- **StoryArc** construit un graphe de liens (appels LLM par lots de 5), route chaque message (1 appel), choisit fils et lignes (0–2 appels), et propose des fusions d'entités par règle de mots (0 appel).
- **Reply Lore**, **Where were we?**, le **reçu mémoire** et le **récapitulatif récent** ne font aucun appel LLM au moment de leur usage ; le **nettoyage de texte** est entièrement déterministe.
- Le **banc LoreBase** est le seul dispositif de jugement systématique : juge LLM pour proposer des labels, puis calcul local de *recall*, *precision* et F2 ; il ne modifie aucun réglage.
- Les 1 791 tests ciblés passent ; aucune mesure avec un fournisseur ou Qdrant réels n'a été faite. Les principales nuances documentaires sont la borne de 20 rapports du tester, l'ajout de faits durables par Living Lore, la persistance historique des mises à jour « retirées » et le comptage des noms par tags.
