# VectTauri — mémoire longue durée pour TauriTavern

> Fork de **VectFox** (KritBlade), adapté à **TauriTavern**. VectTauri reprend toutes les fonctionnalités de VectFox jusqu’à la version **4.1.27** (`vectfox/Dev` `805771b3`), ainsi qu’une sélection de correctifs et d’améliorations jusqu’à **4.1.50** (branche `port/vectfox-dev-4.1.50`, voir le journal ci-dessous), et y ajoute un transport Similharity intégré au WebView (aucun plugin serveur à installer), Qdrant en direct, des appels d’embedding et de Jev depuis le WebView, Story State, Core Facts et Last retrieval.
>
> **Compatibilité :** l’objet public reste nommé `VectFox`, les événements gardent le préfixe `vectfox_*`, les slash commands restent `/vf-*` et les identifiants d’interface gardent le préfixe `VectFox_`. Les extensions écrites pour l’API publique de VectFox fonctionnent donc sans changement. Seuls les réglages sont stockés sous `extension_settings.vecttauri`.

---

**Accès rapide** · [Configuration RP](#configuration-conseillée-pour-le-rp) · [Exemple 64k et 1M](#exemple-avec-64k-en-rp-et-1m-en-extraction) · [Canon et souvenirs](#répartir-le-canon-et-les-souvenirs) · [Dépannage](#faq-et-dépannage)

## Sommaire

1. [Ce que fait VectTauri](#ce-que-fait-vecttauri)
2. [Comment ça marche](#comment-ça-marche)
3. [Installation dans TauriTavern](#installation-dans-tauritavern)
4. [Premier démarrage, pas à pas](#premier-démarrage-pas-à-pas) · [Configurations RP](#configuration-conseillée-pour-le-rp)
5. [L’interface](#linterface)
6. [Page Action](#page-action)
7. [Page Core](#page-core)
8. [Page ChatHistory](#page-chathistory) · [Options actives](#mémoire-rp-et-tableau-de-bord) · [Sauvegardes et dépenses](#sauvegardes-et-dépenses)
9. [Page AutoSync](#page-autosync)
10. [Page WorldInfo : LoreBase et Entity-Lore](#page-worldinfo--lorebase-et-entity-lore)
11. [Page RAG](#page-rag)
12. [Page AgentMode](#page-agentmode)
13. [Page StoryArc](#page-storyarc)
14. [Page PublicAPI](#page-publicapi)
15. [Vectorize Content](#vectorize-content)
16. [Database Browser](#database-browser)
17. [Menu baguette et Reply Lore](#menu-baguette-et-reply-lore)
18. [Slash commands](#slash-commands)
19. [Ajouts propres à VectTauri](#ajouts-propres-à-vecttauri)
20. [Règles d’activation des collections](#règles-dactivation-des-collections)
21. [Anciennes collections](#anciennes-collections)
22. [Limites actuelles](#limites-actuelles)
23. [FAQ et dépannage](#faq-et-dépannage)
24. [Pour les développeurs](#pour-les-développeurs)
25. [Historique des modifications VectTauri](#historique-des-modifications-vecttauri)
26. [Crédits](#crédits)

---

## Ce que fait VectTauri

VectTauri donne au modèle une **mémoire longue** pour les très longs jeux de rôle (des milliers de messages). Plutôt que de résumer la conversation en un texte qui se dégrade à chaque passe, VectTauri :

1. fait lire la conversation par un LLM (le **modèle EventBase**), par **fenêtres** de quelques messages ;
2. en extrait **0, 1 ou plusieurs événements structurés** par fenêtre, selon ce qui s’y passe vraiment ;
3. stocke chaque événement dans une base vectorielle (Standard/Vectra ou **Qdrant**) ;
4. à chaque réponse, **retrouve** les événements utiles au message en cours et les **injecte** dans le prompt.

Un événement ressemble à ceci :

```text
event_type:     item_acquired
importance:     6
summary:        Tav et Astarion achètent une armure à la Porte de Baldur. Astarion se moque des prix.
                Tav achète un plastron de cuir pour 80 po.
DateTime:       1492-08-15T14:00:00
cause:          Tav avait besoin d’une meilleure armure avant l’expédition
result:         Tav porte le plastron ; 80 po dépensées sur la caisse commune
characters:     [Tav, Astarion]
locations:      [Porte de Baldur]
items:          [plastron de cuir]
concepts:       [elf, magie d’ombre, guerre de la Pierre]
sub_tags:       [la Reine des Marées: title]
keywords:       [armure, cuir, plastron, or, achats]
open_threads:   [préparation de l’expédition]
should_persist: false
```

**Champs d’un événement (schéma 1.7) :**

Le schéma courant est **1.7** : la version 1.4 a remplacé `factions` par `concepts` et `sub_tags` ; la 1.5 ajoute `informed_characters` et `resolved_threads` ; la 1.6 ajoute `state_basis` ; la 1.7 ajoute `updates`, que seule l’extraction consciente de la mémoire écrit et que le rappel lit depuis le 20/12. `evolution`, `sensory_detail` et `habit` sont des champs optionnels.

| Champ | Sens |
|---|---|
| `resolved_threads` | Fils, promesses ou questions explicitement résolus dans cette fenêtre (schéma 1.5). |
| `informed_characters` | Personnages explicitement montrés comme connaissant une information privée ; ils doivent figurer dans `characters` (schéma 1.5). |
| `state_basis` | `observed`, `belief` ou `report` : distingue un changement montré, une croyance et un propos rapporté (schéma 1.6, optionnel). |
| `evolution` | Tournant psychologique explicitement observé d’un personnage (champ optionnel, voir [Évolution des personnages](#évolution-des-personnages)). |
| `sensory_detail`, `habit` | Sensation ou habitude explicitement observée, ajoutée quand **Sensory memory** est actif (champs optionnels). |
| `updates` | L’`event_id` d’un événement stocké que celui-ci modifie, écrit par l’extraction consciente de la mémoire (schéma 1.7, optionnel). Au rappel, l’ancien événement est marqué `superseded_by` et le remplaçant est tiré dans le bloc, ou son résumé est mis dans la marque (StoryArc). |
| `characters` | Les **personnages nommés** de l’événement, chacun sous le nom que l’histoire lui donne. Un grade reste avec son nom (« Commandeur Voss »). Une personne que l’histoire ne connaît que par un rôle (« le garde ») n’y est pas : elle est décrite dans `summary`. Le personnage du joueur y figure sous le nom de ses messages, même s’il est raconté à la première personne. Une personne connue **par un seul titre** (« la Reine des Marées ») y reste, marquée `title` dans `sub_tags` : la recherche et l’IA la voient, mais StoryArc et Entity-Lore la laissent hors des « personnes ». |
| `locations` | Les **lieux nommés où l’événement se passe**, un nom par lieu, le plus précis : une pièce dans un bâtiment nommé est ce bâtiment, une ligne d’état qui cite plusieurs lieux ne donne que le plus précis. Une nation ou un royaume est un lieu. Un lieu dont on parle seulement va dans `keywords`. |
| `items` | Les **objets** que les personnages de l’événement tiennent, utilisent, donnent ou trouvent. |
| `concepts` | Les **choses nommées du monde** qu’un lorebook expliquerait : organisations (armée, guilde, église, société secrète), races, kinds de créatures, types et rangs de magie, styles de combat, technologies, guerres et ères, maladies, malédictions, lois et coutumes, termes du monde. Jamais une personne, un lieu ni un objet tenu. Les thèmes (« confiance ») restent dans `keywords`. |
| `sub_tags` | Les **marques** sur un nom : `title` pour un personnage connu par un seul titre. `faction` existe pour un lieu qui est une faction, mais le modèle ne le demande jamais. |
| `factions` | **Champ retiré** en 1.4 : un groupe nommé est un `concept`, une nation une `location`. Les événements enregistrés avant 1.4 le conservent, mais plus rien ne le lit. |

Depuis le schéma 1.4, les `concepts` sont des noms : le contrôle de langue de l’histoire les laisse de côté, comme les autres champs de noms. Ils restent pourtant fusionnés dans `keywords`, pour que la recherche par mot-clé trouve un événement par la race, la magie ou la guerre qu’il nomme.

Un prompt d’extraction personnalisé doit demander lui-même ces champs facultatifs (`informed_characters`, `resolved_threads`, `state_basis`, `evolution`, `sensory_detail`, `habit`) pour en bénéficier ; le prompt intégré les demande selon les options actives.

Autour de cette mémoire, VectTauri propose :

| Fonction | But |
|---|---|
| **EventBase** | Extraire, stocker et retrouver les événements de la conversation. |
| **Summarizer Injection** | Garantir que les N derniers événements sont toujours dans le prompt. |
| **Ghosting** | Retirer du prompt les vieux messages déjà **lus** par EventBase, pour économiser des tokens. |
| **Agent Mode** | Un petit LLM planifie des recherches sous plusieurs angles (Qdrant). |
| **StoryArc** | Suivre les fils narratifs et relier les événements entre eux pour répondre aux questions sur le passé. |
| **LoreBase** | Laisser un LLM choisir les entrées de lorebook utiles à chaque réponse, au lieu des seuls mots-clés. |
| **Entity-Lore** | Écrire automatiquement une entrée de lorebook pour chaque personnage nommé récurrent. |
| **Living lorebook** *(VectTauri)* | Tenir les entrées de lorebook à jour de l’histoire, pour ce chat seulement. |
| **Story State** *(VectTauri)* | Une note courte sur la situation actuelle, injectée à chaque réponse. |
| **Core Facts** *(VectTauri)* | Des événements épinglés, toujours injectés. |
| **Last retrieval** *(VectTauri)* | Voir ce qui a été injecté ou écarté à la dernière réponse, et pourquoi. |
| **Try-it preset** *(VectTauri)* | Allumer d’un coup les interrupteurs de mémoire pour un premier essai, avec aperçu et annulation. |
| **Slash commands** | Piloter VectTauri depuis des Quick Replies et des scripts (`/vf-search`, `/vf-sync`…). |
| **Public API** | Permettre à d’autres extensions de lire et, avec votre accord, modifier les données. |

**Ce que VectTauri ne fait pas :** ce n’est pas un tracker d’état (quêtes, statistiques, inventaire en temps réel). Pour cela, associez-le à un outil dédié comme MVU.

---

## Comment ça marche

### Recherche : deux signaux

Chaque recherche combine :

- **la similarité vectorielle** (le sens : « j’ai faim » trouve « allons déjeuner ») ;
- **le score BM25** (les mots exacts : « Astarion » trouve « Astarion ») ;
- des **filtres** (importance minimale, événements déjà visibles dans le chat) ;
- un **re-rank** pondéré : similarité, importance, persistance et fraîcheur.

### Les trois chemins A1, A2, A3

| | **A1** — Standard + BM25 | **A2** — Standard + Hybrid | **A3** — Qdrant natif |
|---|---|---|---|
| Nécessite Qdrant | Non | Non | Oui (gratuit, open source) |
| Portée des mots-clés | Les ~40 à 100 meilleurs candidats vectoriels (plafond 100) | Les ~60 à 100 meilleurs candidats vectoriels (plafond 100) | **Toute la collection** (index sparse) |
| Fusion | Somme pondérée dans le navigateur | RRF + bonus double signal dans le navigateur | RRF côté serveur, en un seul appel |
| Re-rank importance/fraîcheur | Navigateur | Navigateur | Navigateur par défaut ; serveur opt-in (Qdrant ≥ 1.13) |
| Agent Mode | Non | Non | Oui |
| Échelle | Quelques centaines d’événements | Quelques centaines d’événements | Des milliers et plus |

| Réglage | Chemin obtenu |
|---|---|
| Backend **Standard** + Keyword scoring **BM25** | A1 |
| Backend **Standard** + Keyword scoring **Hybrid** (défaut, Database Browser) | A2 |
| Backend **Qdrant** | A3 |

**Recommandation :** Qdrant (A3) dès que la conversation dépasse quelques centaines de messages. A3 retrouve un mot rare enfoui dans un seul événement ancien, alors que A1/A2 ne le voient que s’il figure déjà parmi les candidats vectoriels.

**À savoir pour EventBase.** Sur **Standard**, EventBase utilise toujours **A1 (BM25)** : le **Method** de la page Core ne pilote que la recherche du **Database Browser**. Sur **Qdrant**, A3 fait le RRF natif puis le re-rank JS de VectTauri ; **Re-rank in Qdrant** est opt-in et ne classe pas comme le JS à poids égaux.

> 💡 **Votre formulation compte.** La recherche part du texte de vos messages. « Tu te souviens pourquoi j’ai payé ta dette ? » rappelle toute l’intrigue de la dette ; « pourquoi j’ai payé 2 000 ? » ne rappelle surtout que les événements qui citent ce nombre. Utilisez les mots qui comptent dans l’histoire.

---

## Installation dans TauriTavern

1. Ouvrir **TauriTavern → Extensions → Install Extension**.
2. Coller l’URL :

```text
https://github.com/Samsli69/VectTauri.git
```

3. Ouvrir VectTauri depuis le panneau Extensions (ou le menu baguette, voir plus bas).
4. Suivre [Premier démarrage](#premier-démarrage-pas-à-pas).

**Il n’y a rien à installer côté serveur** : pas de plugin Similharity, pas de Node.js, pas de Termux. Le shim intégré sert les routes `/api/plugins/similharity/*` directement dans le WebView (voir [Transport intégré](#transport-intégré)).

Utilisez exactement l’URL Git ci-dessus. Une URL de page GitHub (`.../tree/main`) ou un ancien dossier d’extension peut laisser une installation sans `index.js` ; le WebView reçoit alors du HTML au lieu du JavaScript :

```text
Extension "VectTauri" failed to load: TypeError: 'text/html' is not a valid JavaScript MIME type
```

Dans ce cas, désactivez puis supprimez l’ancienne extension, vérifiez que le dossier installé contient `manifest.json`, `index.js` et `vecttauri.css`, puis réinstallez depuis l’URL `.git`.

**Mises à jour :** le manifeste a `auto_update: true`. Une installation par URL Git se met à jour depuis le panneau Extensions (« Check for Updates »).

---

## Premier démarrage, pas à pas

VectTauri s’appuie sur les **profils de connexion** de TauriTavern : un profil enregistre une API, un modèle, une URL et une clé. VectTauri ne retient que le profil choisi. Il vous faut en général deux profils : un pour l’**embedding**, un pour le **modèle EventBase** (qui écrit les événements).

1. **Créer les profils** dans TauriTavern : **API Connections**, configurer la connexion, puis **Create a new connection profile**.
2. **Core → Vector backend** : **Qdrant est le backend par défaut** de l’extension (hôte `127.0.0.1`, port `6333`, puis **Test connection** ; validé avec Qdrant `1.20.2`). Si aucun serveur Qdrant ne tourne encore, choisis **Standard** pour démarrer : c’est le chemin le plus simple pour un premier essai ou un petit chat. Qdrant reste recommandé pour les grandes conversations et nécessaire à StoryArc, LoreBase, Entity-Lore et Agent Mode. Installation de Qdrant : [Doc/getting-started/qdrant-local.md](Doc/getting-started/qdrant-local.md).
3. **Core → Embedding** : choisir le fournisseur ou **SillyTavern profile**, puis **Test connection**. Recommandé : `baai/bge-m3` ou `qwen/qwen3-embedding-8b` via OpenRouter (très bon marché, multilingue). C’est le modèle le plus important pour la qualité du rappel. **Ne changez plus de modèle** après la première vectorisation d’une collection.
4. **Core → EventBase model** : choisir le profil du LLM qui écrit les événements, puis **Test connection**. Modèles rapides et économiques : `openai/gpt-4o-mini`, `google/gemini-3.1-flash-lite`. Réglez **Reasoning effort** selon ce que votre modèle accepte.
5. **Core → Keywords → CJK tokenizer** : choisir la langue de l’histoire **avant** de vectoriser. Les événements sont toujours écrits dans la langue du chat ; ce réglage ne change que le découpage des mots-clés.
6. **Action → Vectorize content → Chat → Vectorize** : construit la première collection. Pour un nouveau chat, **Auto-sync new chats** peut créer cette collection automatiquement.
7. **AutoSync → Auto-sync this chat** : garde la collection à jour automatiquement. Sinon, **Action → Sync chat** à la main, ou `/vf-sync`. Avec **Auto-sync new chats** activé, un chat neuf n’a besoin ni de cette étape ni de l’étape 6.
8. *(Optionnel)* **AutoSync → Summarizer Injection**, puis **Ghosting**.
9. *(Optionnel)* **WorldInfo → LoreBase** et **Entity-Lore** (Qdrant requis).
10. *(Optionnel)* **AgentMode** ou **StoryArc** une fois que le reste fonctionne.

**Pour un essai rapide :** une fois Qdrant et les profils prêts, la carte **Try-it preset** en haut de la page **Core** allume les interrupteurs de mémoire (EventBase, Summarizer Injection, Ghosting, StoryArc, LoreBase, Entity-Lore et l’entrée du persona) et l’auto-sync du chat ouvert. Elle ne touche ni au backend, ni aux profils, ni aux clés, ni aux modèles. Un aperçu liste chaque changement et ce qui manque encore ; **Undo the preset** restaure l’état précédent jusqu’au rechargement de la page. Pour un chat neuf, **Auto-sync new chats** crée la collection au premier message ; pour un chat existant sans collection, vectorisez-le une fois.

Une fois ces choix faits, le reste fonctionne bien avec les valeurs par défaut.

**Disabled** est le premier choix de chaque liste de profils (EventBase model, Agent Mode, StoryArc, LoreBase, Jev) : il efface le profil de ce modèle, qui n’est alors plus appelé.

### Mise à jour depuis une version antérieure

**Continuité RP.** Cette version active huit options sur une installation neuve. Sur une ancienne installation, vérifie les [quatre paires de réglages](#mémoire-rp-et-tableau-de-bord) après la première ouverture. La mise à jour ne lance aucune revectorisation.

Les installations plus anciennes peuvent aussi recevoir les migrations suivantes. Chaque migration est enregistrée et ne s’applique qu’une fois.

| Réglage | Valeur imposée | Pourquoi |
|---|---|---|
| **AutoSync → Events to inject** | `15` | Le résumé court que le chat voit toujours. |
| **AutoSync → Messages kept verbatim** | `1` | Un seul message récent reste verbatim. |
| **Core → Injection → position** | `In chat` | Les blocs de VectTauri sont dans le chat. |
| **Core → Injection → depth** | `2` | Le bloc garde le début du prompt stable d’un tour à l’autre, ce qui profite au cache de prompt. |
| **ChatHistory → EventBase extraction prompt** | *(vide)* | L’extraction repart du prompt intégré du tokenizer CJK choisi, au lieu d’une copie enregistrée d’une version plus ancienne. |
| **Re-rank in Qdrant** | Désactivé | Le classement local sert de référence pour les poids de recherche. |

Les **interrupteurs** de Summarizer Injection et de Ghosting ne sont pas touchés : ils restent comme vous les aviez laissés. Une installation neuve n’a rien à appliquer, elle démarre sur ces mêmes valeurs.

**Nettoyage des réglages morts :** au même démarrage, VectTauri efface les réglages que les anciennes versions enregistraient et que plus rien ne lit — par exemple `agentic_filters_enabled`, `agentic_retrieval_candidates_to_show`, `chunking_strategy`, `batch_size`, `chunk_size`, `enabled_chats`, `summarize_timeout_ms`, `webllm_model`, les anciens modèles d’embedding (`togetherai_model`, `openai_model`, `electronhub_model`, `cohere_model`, `google_model`), `summarize_prompt`, `eventbase_retrieval_filters_enabled` et les anciens drapeaux de debug (`eventbase_debug_logging`, `eventbase_raw_llm_debug`, `debug_vectorizing_log`). Seuls ceux de VectTauri sont visés : le `enabled_chats` du Vector Storage de TauriTavern n’est pas touché.

---

## Configuration conseillée pour le RP

Les libellés de ce guide sont ceux de l’interface anglaise. Pour passer en français, ouvre **ChatHistory → Roleplay memory → Interface · Langue**. La traduction est partielle. Le sélecteur **Advanced** dans la barre latérale révèle les réglages détaillés.

### Trois modèles, trois réglages

| Rôle | Où le régler | Exemple de départ |
|---|---|---|
| Modèle qui joue la scène | TauriTavern, connexion et paramètres de génération du chat | Fenêtre de 65 536 tokens, dont 4 096 réservés à la réponse |
| Modèle qui écrit les souvenirs | **Core → EventBase model** | Profil d’extraction séparé, avec sa propre limite de contexte et de sortie |
| Modèle qui retrouve les textes proches | **Core → Embedding** | Qwen3-Embedding-8B à 4 096 dimensions si c’est le format déjà utilisé par la collection |

**Les 4 096 dimensions d’un vecteur ne consomment pas 4 096 tokens du chat.** La dimension influe sur le volume à stocker et à transférer. Le texte des souvenirs retenus consomme du contexte. Si Qwen retrouve bien les scènes recherchées, tu peux le conserver. Aucun embedding OpenAI n’est requis. Avant de changer de modèle, de fournisseur ou de dimension, exporte la collection et teste la nouvelle configuration sur une collection séparée.

### Exemple avec 64k en RP et 1M en extraction

1. **Vérifie la fenêtre RP après une réponse.** Avec les valeurs du tableau, TauriTavern dispose de 61 440 tokens d’entrée. Dans **Action → Diagnostics → Context**, choisis **Auto** pour lire la limite transmise par l’hôte. Le sélecteur manuel de ce panneau sert à simuler une autre fenêtre.
2. **Laisse le profil automatique gérer les plafonds.** Pour 64k, les cibles hautes sont de 3 500 tokens pour EventBase, 6 000 pour LoreBase, 2 000 pour le résumé et 800 chacun pour Core Facts et Story State. Ces blocs peuvent être désactivés ou utiliser moins de place. Le budget de scène peut encore réduire le total. La fiche du personnage, les instructions, World Info et l’historique se partagent également l’entrée.
3. **Configure l’extracteur séparément.** Si le fournisseur annonce 1 000 000 de tokens et que le catalogue ne le détecte pas, saisis `1000000` dans **EventBase context override**. Essaie `16000` dans **EventBase input target per call**. Cette cible découpe les grandes fenêtres entre messages. Elle ne fusionne pas de petites fenêtres pour atteindre 16 000 tokens.
4. **Teste d’abord un extrait représentatif.** Dans **Action → Vectorize content**, sélectionne quelques échanges avec un dialogue, une promesse et un changement de scène. Examine **Estimate full read** avant de lancer une lecture payante. Vérifie les événements dans **Database Browser**, puis élargis la plage si les résumés sont fidèles.
5. **Contrôle le rappel.** Pose une question sur la promesse dans **Action → Query Tester**. Après une vraie réponse, compare **ChatHistory → Last retrieval** et **Diagnostics → Context**. Le classement explique la sélection. Le rapport de contexte montre la place réellement occupée ou estimée par les blocs.

Voir les [huit profils de contexte](#profils-automatiques), le [calcul du coût](#prévoir-les-appels-et-leur-coût) et la [reprise après interruption](#reprendre-une-extraction-interrompue).

### Réglages selon la campagne

Ces valeurs sont des points de départ à tester. Les profils enregistrables dans **ChatHistory → Memory profiles** ne couvrent que les préférences de recherche. Les réglages de fournisseur, d’extraction et de synchronisation se configurent séparément.

| Priorité | Réglages de départ | Ce qu’il faut vérifier |
|---|---|---|
| Découvrir VectTauri | Standard, EventBase seul, 10 événements par réponse, synchronisation manuelle | Une requête ciblée retrouve un événement connu. |
| Dialogues et évolution lente | 6 à 10 événements par réponse, indices d’état et évolution actifs, fenêtres de 2 messages | Vérifie la direction des sentiments et les changements temporaires dans **Review story**. |
| Exploration avec un gros lorebook | Qdrant, 8 à 10 événements, LoreBase sur une sélection limitée | Vérifie que le lieu apparaît une fois et que le lore laisse de la place à l’historique. |
| Longue campagne avec un extracteur coûteux | Essaie 4 messages par fenêtre sur une nouvelle collection et 2 tours par synchronisation si le résumé automatique le permet | Compare le nombre d’appels estimé et les faits retenus par fenêtre. Augmente le plafond de 3 événements si une scène dense perd des détails. |
| Branche alternative | Commence par vérifier la collection active et les empreintes. Active **Strict branch isolation** si la branche reçoit des souvenirs étrangers. | Contrôle le rappel après un changement de branche. Le mode strict suspend notamment StoryArc et Story State. |

### Répartir le canon et les souvenirs

| Information | Emplacement conseillé | Exemple |
|---|---|---|
| Identité, personnalité de départ, règles de jeu | Fiche ou instructions du personnage | Arthas veut protéger son peuple. |
| Règle du monde à rappeler à un déclencheur précis | World Info avec ses clés habituelles | Une règle particulière s’applique quand un rituel est nommé. |
| Région, faction ou légende évoquée de multiples façons | Entrée sélectionnée dans [LoreBase](#lorebase) | Une ancienne cité est désignée par son surnom. |
| Fait vécu et daté | EventBase | Une décision prise devant un témoin a rompu une alliance. |
| Situation actuelle à maintenir | Story State, ou Core Facts pour un fait épinglé | Les anciens alliés se retrouvent pour négocier. |

Garde les constantes, scripts et déclencheurs complexes dans World Info. Pour les entrées descriptives, commence par **WorldInfo → Choose entries → Tick suggested**, relis la sélection et active seulement les entrées utiles. Évite de vectoriser tout le livre dans deux systèmes à la fois. Si une même phrase revient dans le lore et un souvenir, consulte **EventBase and World Info** avant de modifier le texte source.

**Exemple de changement de personnalité.** Si Arthas renonce à une conviction après une série de pertes, conserve sa personnalité initiale sur sa fiche. Vérifie dans **Review story** le déclencheur, la date et les témoins. Une décision sous contrainte ou un flashback ne suffit pas à établir une transformation durable. Si le comportement paraît incohérent, vérifie d’abord quels souvenirs ont atteint le modèle. La détection repose sur les faits extraits et peut manquer une nuance implicite.

### Contrôles de routine

- **Nouveau chat** — active **AutoSync → Auto-sync new chats** si tu acceptes les appels d’extraction automatiques. Une branche ou un checkpoint demande toujours de choisir sa mémoire.
- **Après une modification ancienne** — ouvre **Backend health → Check coverage**. Un taux de 100 % peut masquer une fenêtre de transition ratée en cas de chevauchement. Vérifie aussi la liste des fenêtres et relis uniquement la plage nécessaire.
- **Avant un import ou un changement d’embedding** — télécharge le JSON de la collection. Exporte séparément les lorebooks et leurs sélections. Une sauvegarde de collection ne contient pas tout le chat ni les réglages de TauriTavern.
- **Avant une longue extraction** — consulte l’estimation, puis **Model usage** après quelques appels. Les coûts absents du rapport restent inconnus. Le [suivi des dépenses](#sauvegardes-et-dépenses) conserve les réserves dans le stockage local, indépendamment des statistiques de session.
- **Pour comparer deux réglages** — utilise les mêmes questions et change une seule option à la fois. **Compare ranks** réordonne localement les candidats de la dernière trace. Une nouvelle recherche ou **Compare by meaning** peut utiliser des embeddings facturés.

---

## L’interface

Le panneau est découpé en pages :

| Page | Contenu |
|---|---|
| **Action** | Interrupteur général, vectorisation, synchronisation, Database Browser, nettoyage du texte, diagnostics (Checks, Backend health, Context, Query Tester), Recall Lab, debug, données stockées. |
| **Core** | Backend vectoriel, embedding, modèle EventBase, récupération, position d’injection, scoring des mots-clés, tokenizer. |
| **ChatHistory** | Extraction EventBase, récupération, poids du re-rank, prompt d’extraction, Story State, Core Facts, Last retrieval, Roleplay memory (dont langue), sauvegardes locales et dépenses. |
| **AutoSync** | Synchronisation automatique, collection utilisée dans ce chat, Summarizer Injection, Ghosting. |
| **WorldInfo** | LoreBase (lorebooks, modèle, testeur), Entity-Lore et Living lorebook. |
| **RAG** | Texte et balise XML autour de la mémoire injectée. |
| **AgentMode** | Planificateur de recherches. |
| **StoryArc** | Mode StoryArc, liens entre événements, graphe, entités. |
| **PublicAPI** *(Development)* | Marque des requêtes LLM, réponses aux autres extensions. |

**Vue Standard ou Advanced.** Au pied de la barre de navigation, un sélecteur choisit la vue. La vue **Standard**, par défaut, cache les réglages dont la plupart des utilisateurs n’ont pas besoin ; la vue **Advanced** les montre tous. Ce README décrit tous les réglages : si l’un d’eux n’apparaît pas (par exemple **Search memory on each reply**, **Search pieces**, **Retrieval timeout**, les limites de débit ou les poids du re-rank), passez en vue **Advanced**. Le choix est enregistré, et un réglage caché garde sa valeur et continue de s’appliquer.

Le second sélecteur, au même endroit, choisit le thème : **Dark** (sombre, thème Night Slate, par défaut) ou **Light** (clair, thème Soft Silver).

---

## Page Action

### Master switch — Enable VectFox

**But :** couper VectTauri d’un coup. **Off :** rien n’atteint le prompt et l’auto-sync se met en pause ; les outils de la page (vectorisation, browser, diagnostics) restent utilisables. Équivalent : `/vf-enable`.

### Memory

| Bouton | Usage |
|---|---|
| **Vectorize content** | Ouvre [Vectorize Content](#vectorize-content) pour mettre un chat en mémoire. |
| **Sync chat** | Lit les messages qu’EventBase n’a pas encore lus dans ce chat, après confirmation (avec le nombre de messages). Équivalent : `/vf-sync`. |
| **Open browser** | Ouvre le [Database Browser](#database-browser). Équivalent : `/vf-browser`. |
| **Edit patterns** (Text Cleaning) | Motifs qui retirent le balisage et le bruit des messages avant lecture (balises fonctionnelles, panneaux d’état…). |
| **Show progress** | Réaffiche le panneau de progression d’une vectorisation masquée. |

### Checks

| Outil | Usage |
|---|---|
| **Diagnostics** | Vérifie chaque partie de la configuration et liste ce qui passe, avertit ou échoue. Premier réflexe en cas de problème. |
| **Backend health** | Compteurs en direct du backend vectoriel, carte **Embedding calls & cache** (requêtes, tokens rapportés et cache exact, rafraîchie toutes les 5 s, **Reset counters**) et **Model usage**. |
| **Query Tester** | Tapez un message : affiche ce qu’EventBase injecterait, ou pourquoi il ne trouve rien. Rien n’est envoyé. Idéal pour régler les seuils. |
| **Recall Lab** | Lance un jeu de questions étiquetées dans la vraie recherche EventBase (dry-run) et compare deux profils de réglages. |
| **Summarizer preview** | Affiche le bloc Summarizer qui serait injecté ce tour-ci, sans l’injecter. |

**Production tests.** Dans **Diagnostics → Checks**, la case **Production tests** lance en plus de vrais appels d'embedding, écritures et recherches dans des collections `vf_test_*` temporaires de votre backend réel. Ces appels peuvent être facturés par votre fournisseur, et une collection peut rester dans Qdrant si son nettoyage échoue (le balayage de fin de run tente de la supprimer ; les collections préexistantes ne sont pas touchées). À n'activer que pour un diagnostic ciblé.

### Embedding calls & cache

Dans **Diagnostics → Backend health**, la carte **Embedding calls & cache** (rafraîchie toutes les 5 s, bouton **Reset counters**) montre, depuis le chargement ou le dernier reset :

- **Provider requests** : requêtes d'embedding comptées (`Requests`), textes portés (`Texts sent`), échecs (`Failures`), durée moyenne et dernière durée (`Average duration`, `Last duration`), **tokens rapportés par le fournisseur** (`Prompt tokens`, `Total tokens`), appels avec ou sans rapport (`Calls with token report`, `Calls without token report`) et détail **par source** (par exemple `openrouter`, `custom`, `ollama` ; libellés assainis, 16 lignes au plus, surplus dans `other`) ;
- **Exact embedding cache** : textes demandés (`Texts requested`), hits, requêtes rejointes en vol (`Shared in-flight`), nouveaux appels (`Misses (new flights)`), contournements sans empreinte (`Bypassed (no digest)`), évictions LRU (`Evictions`), entrées / maximum (`Entries`, 256 au plus) et appels en vol (`In flight`).

Les tokens viennent uniquement de l'usage fourni par le fournisseur : `usage.prompt_tokens` ou `input_tokens`, `usage.total_tokens`, `prompt_eval_count` d'Ollama, ou le champ `usage` du plugin quand il le renvoie. Ils ne sont jamais estimés depuis le texte ; un hit de cache ne fait aucune requête et ne rapporte donc aucun token. Un appel sans rapport utilisable est compté dans `Calls without token report` (`tokenReports + tokensUnknown = calls`), et la carte affiche la note « Host-side embeddings excluded; tokens only from provider usage; no tariff or USD. »

**Limites.** Pas de tarif ni de coût en USD : les embeddings restent hors du ledger de dépenses et **Model usage** ne couvre que les appels de génération ; les tokens affichés sont seulement ceux que le fournisseur ou le plugin rapporte (les appels sans rapport restent inconnus). Les appels d'embedding **côté hôte** ne sont pas comptés (Standard avec un embedding hébergé, insertions côté hôte ou plugin). Hors TauriTavern, un appel du plugin à `batch-embeddings` compte pour **une** requête HTTP, quel que soit le nombre de textes qu'elle porte ; sous TauriTavern, le shim WebView compte les requêtes fournisseur réelles (les lots OpenAI sont envoyés par 32 textes, une requête par lot ; Ollama = une requête par texte) et le rapport du plugin est ignoré pour éviter le double comptage — ce dédoublonnage n'a pas été validé sur un hôte réel. Les compteurs sont de **session**, non persistés : ils repartent au rechargement, au reset, ou quand le cache est vidé (`Reset counters` remet les compteurs à zéro sans jeter les vecteurs en cache). Les requêtes `skipCache` (insertions) comptent comme appels fournisseur mais pas comme consultations du cache. Aucun texte, prompt, URL, modèle, clé ni message d'erreur n'est conservé dans les compteurs.

### Recall Lab

**But :** mesurer la récupération EventBase sur **vos propres questions étiquetées** et comparer deux réglages. Ouvre **Action → Checks → Recall Lab → Open Recall Lab**. Le dialogue accepte un dataset JSON (collé, chargé depuis un fichier ≤ 2 Mio, ou l’exemple fourni) et des overrides optionnels pour le profil B.

Chaque question passe par la **vraie recherche de réponse EventBase en dry-run** (`retrieveEvents` + `formatRetrievedMemories`), avec **Agent Mode et Story Arc forcés off** : aucune écriture dans EventBase ou Qdrant, aucune extraction LLM, rien d’injecté dans le prompt. Les embeddings de requête peuvent être envoyés à votre fournisseur et facturés. Le rapport donne Recall@K, recallAll, MRR, nDCG@K, contamination (IDs interdits), fausse supersession (IDs périmés non résolus ; un événement périmé injecté avec son remplaçant ou son résumé est résolu), octets du bloc et questions en échec, avec un tableau par question et une comparaison B − A ; **Export report** télécharge le JSON. Il faut un chat ouvert et une collection EventBase en usage non mise en pause.

Un attendu manqué reçoit aussi sa **cause** de récupération, lue dans la trace de la recherche : `not_retrieved` (absent des candidats), `below_min_importance`, `deduped`, `filtered_other` (déjà dans le contexte récent), `already_core_fact`, `ceded_to_variety`, `ceded_to_recall`, `below_top_k`, `trimmed_by_budget`, ou `unknown` quand aucune trace n’est disponible ; en comparaison de deux collections, `not-stored` ou la cause de l’événement stocké le plus proche. Un résumé **Why memories were missed** est affiché par profil. La trace reste en mémoire et s’arrête à 60 candidats ; le détail et les limites sont dans [Recall Lab](Doc/features/recall-lab.md).

**Comparer deux extractions** : le menu **Profile B collection** fait lire au profil B une autre collection du même chat (par exemple une copie extraite avec **Show stored events to the extractor**). Chaque profil lit alors sa seule collection, et les événements sont reconnus par leurs messages sources, leur type et leur résumé ; chaque fait manqué dit s’il n’a pas été stocké ou s’il a été stocké sans être trouvé.

Des **runs réels** ont été produits les 19–20/12/2026 (14 rapports, dont 13 sur la collection de 89 événements et 1 pilote sur 166 ; qwen3-embedding-8b) ; résultats, limites de méthode et prochaines expériences dans [le journal des runs](Doc/formation/recall-lab-runs-2026-12-20.md).

Un **protocole contrôlé** a ensuite été exécuté le 20/12/2026 (20 configurations × 3 jeux, harnais headless appelant la vraie `retrieveEvents()` contre Qdrant et les embeddings réels) : [protocole](Doc/formation/recall-lab-protocol-2026-12-20.md) et [résultats bruts](Doc/formation/recall-lab-protocol-results-2026-12-20.json). Il valide le réglage natif + poids 0,05/0,05 + gap 10, montre que `gap 2` est un mode « rappel maximal » (24 contaminations sur v4) et que la dédup 0,92 n'est pas démontrée.

Un **micro-A/B d'extraction consciente** a aussi été exécuté (13 fenêtres deepseek, 2 fenêtres GPT-6 Luna) : [extraction](Doc/formation/recall-lab-extraction-2026-12-20.md) et [résultats bruts](Doc/formation/recall-lab-extraction-results-2026-12-20.json). Aucun `known` n'est émis ; les liens `updates` n'apparaissent qu'avec GPT-6 Luna (3 liens) ; les événements augmentent et le coût d'entrée monte d'environ 1 000 jetons par fenêtre. Le réglage reste opt-in.

Un **micro-test de génération** a été tenté sur 4 questions v5 avec `gpt-6-luna` : [génération](Doc/formation/recall-lab-generation-2026-12-20.md). Deux questions ont abouti (v5-01 : 1 avec / 1 sans ; v5-02 : 2 avec / 0 sans) ; v5-03 et v5-04 ont été bloquées par le filtre de sécurité du fournisseur sur ce chat adulte. Ce n'est pas l'évaluation RP (voix, agence, cohérence).

Un **suivi Gemma 4 IT** (`google/gemma-4-31b-it`, sans Glistening Gem/nokeep) a ensuite été exécuté : [Gemma](Doc/formation/recall-lab-gemma-2026-12-20.md) et [résultats bruts](Doc/formation/recall-lab-gemma-results-2026-12-20.json). Il passe les 4 prompts de génération (v5-01 1/1, v5-02 2/0, v5-03 1/0, v5-04 1/0) et produit 2 `updates` sur les 13 fenêtres d'extraction, toujours 0 `known`. « IT » ne veut pas dire « non censuré » ; c'est un candidat, pas une preuve.

Un **test Muse Ember 1.1 / GLM 5.3 Flash** (avec/sans thinking, sans Glistening Gem/nokeep) a été ajouté : [Muse/GLM](Doc/formation/recall-lab-thinking-2026-12-20.md) et [résultats bruts](Doc/formation/recall-lab-thinking-results-2026-12-20.json). Les deux modèles pensent obligatoirement. En extraction, le thinking est tronqué à 4 096 jetons ; GLM en `reasoning_effort: low` donne 5 événements, 2 `updates`, 0 `known` sur 3 fenêtres. En génération, GLM thinking obtient 2/2/2, GLM low 2/2/0, Muse 2/bloqué/bloqué.

Un **test DeepSeek 4.1 Flash 1214 / 1214-uncensored** (avec/sans `:thinking`, sans Glistening Gem/nokeep) a été ajouté : [DeepSeek 1214](Doc/formation/recall-lab-deepseek-1214-2026-12-20.md) et [résultats bruts](Doc/formation/recall-lab-deepseek-1214-results-2026-12-20.json). Sans thinking : `1214` 6 événements / 1 `updates`, `1214-uncensored` 7 événements / 2 `updates`, 0 `known`. En thinking, l'extraction tronque à 4 096 jetons (32–43 s/appel). Génération : `1214` 1/2/2, `1214:thinking` 2/1/2, `1214-uncensored` 2/2/0, `1214-uncensored:thinking` **2/2/2** ; aucun blocage de filtre.

Un **test synthétique `known`** a montré que le chemin de skip **fonctionne** : [test known](Doc/formation/recall-lab-known-2026-12-20.md) et [résultats bruts](Doc/formation/recall-lab-known-results-2026-12-20.json). DeepSeek 1214 base/uncensored sautent M1/M2 sur 64–65 ; Gemma 4 IT saute M2 et lie M1 sur 92–93 ; GLM low saute M1/M2 sur 92–93. Les 0 `known` des fenêtres réelles venaient de l'absence de vrais doublons, pas d'un chemin cassé. Le gain réel reste à mesurer par le protocole à deux copies.

Une **boucle RP headless** de 6 tours neutres (générés par DeepSeek 1214-uncensored thinking, extraits en A mémoire OFF / B ON) a donné A = 10 événements, B = 9, **0 `known`, 0 `updates`** : [boucle RP headless](Doc/formation/recall-lab-rp-headless-2026-12-20.md) et [résultats bruts](Doc/formation/recall-lab-rp-headless-results-2026-12-20.json). B avait 5–6 voisins par tour, dont les promesses pertinentes, mais les nouveaux tours ajoutaient des détails nouveaux. Le skip est rare en RP neuf ; ce n'est pas la partie TauriTavern.

Une **boucle RP longue** de 15 tours avec rappels volontaires (promesse répétée mot pour mot, promesse modifiée) a donné A = 20 événements, B = 18, **0 `known`, 1 `updates`** : [boucle RP longue](Doc/formation/recall-lab-rp-long-2026-12-20.md) et [résultats bruts](Doc/formation/recall-lab-rp-long-results-2026-12-20.json). Le `updates` du tour 7 lie la promesse modifiée (maison séparée) à la promesse du tour 4 ; le `known` reste rare même avec des répétitions, car chaque scène ajoute du contexte. Le vrai intérêt de la mémoire consciente est donc `updates`.

**Lecture de `updates` au rappel (20/12/2026).** Le lien n'est plus seulement stocké : quand un événement périmé remonte, le rappel tire le remplaçant dans le bloc simple (EventBase et Agent Mode), marque l'ancien `superseded_by: msg N` et le nouveau `updates: msg M`, et suit les chaînes jusqu'au plus récent. En StoryArc, le bloc garde ses événements et reçoit le résumé du remplaçant dans la marque. Aucune suppression, aucun appel modèle en plus ; une collection sans lien est inchangée. Recall Lab distingue désormais `resolvedStaleInjectedIds` (périmé résolu) de la fausse supersession non résolue ; la fixture RP porte les liens `updates` de ses paires `stale`. Les tests couvrent chaînes, cycles, liens multiples, branche, budget et StoryArc. **Reste** : un run réel sur une collection qui contient effectivement des liens (la collection de 89 événements a été extraite avant le lien) et l'évaluation RP TauriTavern.

Le rapport JSON inclut désormais un **snapshot des réglages effectifs A/B** (`settings` et `settingsHash`), le **hash du dataset**, la **version de l’extension**, le **backend** et le **modèle d’embedding** (ou l’identifiant du profil d’embedding). Les métadonnées de collections et l’état interne sont exclus ; les valeurs qui ressemblent à des secrets sont remplacées par `[redacted]`. Le snapshot contient aussi les prompts, les URL de fournisseurs et les budgets : relis le rapport avant de le partager. Voir [Report snapshot](Doc/features/recall-lab.md#report-snapshot).

Le schéma JSON (v1, et v2 avec groupes et `matching`), les définitions des métriques, la comparaison de deux extractions, la fixture RP (42 questions sur 34 événements) et les limites de la v0 sont dans [Doc/features/recall-lab.md](Doc/features/recall-lab.md).

### Debug

- **Console verbosity** : Off, Lifecycle, Verbose, Trace. Erreurs et avertissements s’affichent toujours.
- Journaux ciblés : **Injection** (ce qui est injecté, où et pourquoi), **Raw LLM reply** (réponse brute du modèle pour chaque fenêtre EventBase), **Agent Mode** (plans et résultats du planificateur), **Qdrant backend**.
- **Compare re-rank** : avec le re-rank natif, exécute aussi le re-rank JS et journalise l’écart (double le coût). **Compare per event** ajoute le détail par événement.

### Stored data

- **Purge everything** : supprime **tout le dossier de vecteurs local de SillyTavern** — y compris les collections du Vector Storage de TauriTavern, pas seulement celles de VectTauri — ainsi que **toutes les sauvegardes locales** conservées sur cet appareil dans IndexedDB, puis réinitialise tous les réglages VectTauri sauf l’interrupteur général ; **un serveur Qdrant conserve ses données**. Confirmation demandée ; rechargez ensuite la page.
- **Clean up corrupted** : supprime les collections que VectTauri ne peut pas lire, ainsi que les collections `file_*` propres à TauriTavern (pièces jointes de la Data Bank), après confirmation.
- **Clean up locks** : retire les verrous qui pointent vers des chats ou personnages disparus (collections et lorebooks).

---

## Page Core

### Vector backend

| Réglage | Usage |
|---|---|
| **Backend** | **Standard** (Vectra, stocké par TauriTavern, rien à installer) ou **Qdrant** (base vectorielle, chemin A3). |
| **Host / Port** | Adresse de votre serveur Qdrant local (`127.0.0.1:6333` par défaut). Quand vous quittez le champ (ou **Entrée**), VectTauri se reconnecte au nouveau serveur, comme pour **URL** ; un échec s’affiche dans un toast. |
| **Use Qdrant Cloud / URL / API key** | Qdrant Cloud : l’URL du cluster et sa clé. La clé collée dans **API key** est gardée dans le store d’extension de TauriTavern (jamais dans les réglages) ; la boîte affiche *Key saved* au rechargement et la poubelle la supprime. Le transport intégré l’envoie à Qdrant, et **Diagnostics** l’utilise aussi. Si le WebView refuse l’appel (CORS, CSP), il repasse par le `fetch` HTTP natif de Tauri quand l’hôte l’expose. |
| **One shared collection** | Tous les chats dans une seule collection (`vecttauri_main`), séparés par filtres. Off : une collection par chat. L’activation demande confirmation : les collections existantes par chat ne sont plus lues ; rien n’est supprimé et revenir en arrière les relit. |

### Embedding

**But :** le modèle qui transforme le texte en vecteurs. ⚠️ Changer de fournisseur ou de modèle après vectorisation casse la récupération : il faut revectoriser.

| Réglage | Usage |
|---|---|
| **Provider** | SillyTavern profile, Transformers (local), Ollama, OpenRouter, vLLM. |
| **Ollama URL / Model / Keep model in memory** | Pour Ollama : URL propre ou celle de TauriTavern, modèle, garder le modèle chargé entre les appels. |
| **vLLM URL / Model / API key** | Pour vLLM ou tout serveur compatible OpenAI (ex. NanoGPT). La clé est aussi copiée localement pour le shim. |
| **OpenRouter Model / API key** | Modèle d’embedding OpenRouter (défaut `openai/text-embedding-3-large`). |
| **Max calls / Per seconds** | Limite de débit des appels d’embedding. `0` : aucune limite. Les fournisseurs locaux ne sont jamais limités. |
| **Insert batch size** | Textes par requête d’embedding (défaut 50). |
| **Cached collections** | Collections dont les enregistrements de chunks restent en mémoire pour le backend intégré (défaut 4, de 1 à 16). Plus haut : plus rapide, plus de mémoire. Baissez-le si la mémoire est juste. |
| **Hedge slow calls** | Une requête muette depuis 15 s est renvoyée sur une connexion neuve ; la première réponse gagne. OpenRouter, vLLM et les profils Custom (les fournisseurs locaux ne sont jamais doublés). Laissez-le actif. |

**Cache et compteurs :** le cache exact d'embeddings garde jusqu'à 256 entrées (LRU, clé fournisseur + modèle + endpoint + dimension + empreinte du texte) ; les requêtes fournisseur et les compteurs du cache (hits, partages en vol, misses, évictions, entrées) sont visibles dans **Action → Backend health → Embedding calls & cache** (voir [Page Action](#page-action)). Les compteurs sont de session et sans coût USD ; la même carte compte les tokens rapportés par le fournisseur (`Prompt tokens`, `Total tokens`, `Calls with token report`, `Calls without token report`), jamais estimés.

### EventBase model

**But :** le LLM qui écrit les événements (et dont Agent Mode peut hériter).

| Réglage | Usage |
|---|---|
| **Provider / Profile / Model** | Profil TauriTavern conseillé. Les modes OpenRouter et vLLM manuels existent encore mais sont en voie de retrait. |
| **Max calls / Per seconds** | Limite de débit des appels EventBase et Agent Mode. |
| **Send temperature** | À couper pour un modèle qui répond « Unsupported value: 'temperature' ». |
| **Use max_completion_tokens** | À activer pour un modèle qui l’exige à la place de `max_tokens`. |
| **Reasoning effort** *(VectTauri)* | None, Minimal, Low ou Model default. Voir [Reasoning effort](#reasoning-effort). |

### Retrieval

| Réglage | Usage |
|---|---|
| **Search memory on each reply** | **Off :** une réponse ne cherche rien dans EventBase et n’envoie aucun bloc mémoire ; les souvenirs ne vont que là où `/vf-search` les place. Summarizer, Core Facts, Story State et Ghosting gardent leurs propres interrupteurs. |
| **Query depth** | Nombre de messages récents qui forment le texte de recherche (défaut 2). |
| **Start after** | Nombre de messages avant que la mémoire soit injectée. `0` : dès le premier. |
| **Skip visible events** | Écarte les événements des N derniers messages, que l’IA lit encore. `0` (défaut) est le bon choix dans la plupart des cas. |
| **Dedup window gap** | Des événements semblables (même type, même distribution) à moins de N messages d’écart comptent pour un. Défaut 10. L’échappement par similarité ≥ 0,75 lit la **similarité brute** (`vectorScore`, repli `score`), jamais un score fusionné, une formule ni un bonus d’ancre ; les paires en re-rank natif/formule gardent la règle existante. |
| **Anchor boost** | Bonus pour un événement dont un mot-clé figure dans votre dernier message (défaut 0,20). |
| **Search pieces** | Nombre maximum de morceaux dans lesquels un long message est cherché (défaut 4, de 1 à 16). Au-delà, les premiers et les derniers sont gardés, ceux du milieu tombent. Chaque morceau coûte un embedding. |
| **Retrieval timeout (ms)** | Combien de temps un tour attend la mémoire avant de partir sans elle. |
| **Re-rank in Qdrant** | Qdrant pondère importance, persistance et fraîcheur dans sa propre requête (Qdrant 1.13+). **Off par défaut** depuis l’audit du 12/12/2026 : à poids égaux, Qdrant ne donne pas le même ordre que le classement de VectTauri, car sa « similarité » est un score de fusion RRF et non un cosinus. Les installations qui l’avaient sur on sont repassées une fois sur off ; vous pouvez le rallumer. Détail : [hybrid-backend-comparison.md](Doc/technical/hybrid-backend-comparison.md). |
| **Toast when a search starts / Toast with the result count** | Notifications de recherche. |

### Injection

- **Position** : *Before main prompt*, *After main prompt* ou *In chat, at a depth*. **In chat** garde la partie du prompt au-dessus du chat cacheable chez le fournisseur ; les deux autres non.
- **Depth** : combien de messages avant la fin du chat les blocs sont insérés (défaut 2).

Tous les blocs VectTauri (mémoire, Summarizer, Core Facts, Story State) vont à cet endroit.

**Toast jaune « bloc coupé » :** si TauriTavern retire du prompt envoyé l’un de ces quatre blocs faute de place, un toast jaune le nomme et indique le **Context Size** à régler pour qu’il tienne. Seules les données réellement envoyées sont contrôlées : un bloc d’une autre extension ne déclenche rien.

### Keyword scoring

| Réglage | Usage |
|---|---|
| **Method** | **BM25** (re-rank des résultats vectoriels, A1) ou **Hybrid** (fusion vecteur + BM25, A2, défaut). Sur Qdrant, la fusion se fait côté serveur. |
| **BM25 k1 / BM25 b** | Saturation de la répétition (1,2–2,0) et pénalité de longueur (0,75 typique). |
| **Collection-wide word rarity** | Calcule la rareté de chaque mot sur toute la collection (IDF). Les lectures servent le cache pendant qu’un recalcul en arrière-plan le rafraîchit (après 256 écritures ou 10 minutes) ; purge et import recalculent tout de suite. À couper si c’est lent. |
| **Query keyword budget** | Nombre maximum de mots-clés tirés de la requête, mots CJK d’abord. |
| **Fusion** | **RRF** (par rang, sans réglage) ou **Weighted** (par score, avec **Vector weight** et **Text weight**). **RRF K** : 60 typique. |

### Keywords — CJK tokenizer

Découpage des mots pour BM25 : défaut (Intl.Segmenter, adapté au chinois, au coréen et aux écritures latines), **Jieba** (chinois simplifié), **Jieba TW** (chinois traditionnel), **TinySegmenter** (japonais). Les deux Jieba sont fournis avec VectTauri et chargés au premier usage : rien n’est téléchargé depuis Internet. Toutes les langues fonctionnent ; anglais, japonais, coréen, chinois traditionnel et simplifié ont une liste de mots vides dédiée.

⚠️ Le tokenizer est **verrouillé dans chaque collection Qdrant** à la première écriture. Le changer ensuite déclenche un avertissement « Tokenizer mismatch » : revenez à l’ancien mode ou revectorisez la collection.

---

## Page ChatHistory

### Mémoire RP et tableau de bord

Sur une nouvelle installation, les huit options ci-dessous sont actives. Chaque ligne représente une paire pour la mise à jour.

| Objectif | Interrupteurs dans ChatHistory | Emplacement |
|---|---|---|
| Adapter la mémoire au contexte disponible | **Automatic context profile** et **Scene-based memory budget** | Advanced → EventBase retrieval |
| Retrouver un engagement ou une date | **Recall open threads** et **Recall by date** | Advanced → EventBase retrieval |
| Retrouver un détail qu’aucun souvenir n’a gardé | **Quote exact words** | Advanced → EventBase retrieval |
| Suivre un personnage dans le temps | **Character state hints** et **Character evolution** | Advanced → EventBase retrieval |
| Prioriser les souvenirs et éviter les répétitions | **Memory tiers** et **Consolidate overlapping memories** | Roleplay memory |

**Lors de la première mise à jour**, une paire dont les deux options étaient coupées sera activée, même si ce choix était volontaire. Les anciennes versions enregistraient aussi les valeurs par défaut. Si un interrupteur était déjà actif, les valeurs enregistrées de la paire sont conservées. Tu peux ensuite désactiver chaque option indépendamment. Ces choix survivent au redémarrage.

La mémoire sensorielle, l’isolation stricte, la sauvegarde automatique, le profil secondaire et les plafonds de dépenses restent facultatifs. En bas de **ChatHistory → Roleplay memory**, le sélecteur **Interface · Langue** propose le français pour la navigation, les principaux réglages RP et une partie des diagnostics. Les noms de profils, les textes du chat et les instructions des modèles restent inchangés.

- **Memory tiers** classe les souvenirs vérifiés selon leur âge en messages. Les seuils de la mémoire immédiate et récente sont de 12 et 120 messages. Un fait persistant ou d’importance 9 ou 10 reste permanent. Le classement réduit progressivement le poids des faits anciens peu pertinents lorsque la similarité est disponible. Les fils ouverts et les tournants psychologiques sont protégés.
- **Consolidate overlapping memories** regroupe dans le contexte les copies observées identiques dont les fenêtres se chevauchent. La base reste intacte. Les révélations privées et les événements liés sont conservés.
- **Sensory memory** ajoute au prompt d’extraction intégré les sensations et habitudes explicitement observées (`sensory_detail` et `habit`). Seuls les nouveaux événements en bénéficient. Le rappel ordinaire peut les inclure dans les indices d’état. Un prompt personnalisé doit demander lui-même ces deux champs.
- **Strict branch isolation** réserve la recherche au chat actif et vérifie les empreintes des messages. Une collection sans ces données peut ne rien rappeler. Cette option suspend le routage StoryArc et Agent Mode pour la recherche, les résumés, le masquage des anciens messages, les faits épinglés et Story State. Elle ne modifie ni le chat ni les règles de World Info.

Dans **Action → Diagnostics → Context → Review story**, sélectionne un personnage, un lieu ou un objet puis déplace le curseur pour remonter le récit. Le tableau utilise les événements vérifiés de la collection active et affiche les 20 derniers résultats de la sélection. Les liens entre noms et objets indiquent une mention commune. Ils ne prouvent ni possession ni connaissance. Les révélations privées y restent masquées. Un clic sur une relation explicite charge le duo dans l’éditeur de Story State. Enregistre uniquement après avoir vérifié le sens de la relation. Les fils et conséquences utilisent les faits observés, les liens de causalité enregistrés et les correspondances textuelles signalées comme possibles.

**ChatHistory → Last retrieval → Compare ranks** simule un classement par similarité, importance ou position sur les candidats admissibles de la dernière trace disponible. Les scores et statuts d’origine restent visibles. Les lignes sans valeur comparable sont exclues. Les positions sont propres à chaque chat. Cette simulation locale ne déclenche aucun appel.

### Sauvegardes et dépenses

**Back up now** enregistre une copie locale en clair de la collection EventBase active avec ses vecteurs disponibles. **Automatic local backup** actualise cette copie après une synchronisation, au maximum une fois par heure. Les exports vides ou signalés comme tronqués sont refusés. Une seule copie par compte et collection est conservée dans IndexedDB ; **Purge everything** supprime ces copies locales. Pour la garder hors de TauriTavern, utilise **Local backups → Download JSON**. Pour restaurer, ouvre **Action → Database Browser → Import a collection**, sélectionne le JSON et vérifie la destination avant toute confirmation de remplacement. Un changement de modèle peut nécessiter de recalculer les embeddings.

**Model routing and spending** permet de choisir un profil secondaire compatible pour les extraits de deux messages au plus, dans la limite de **Short excerpt limit** (1 000 caractères par défaut). Le profil secondaire reçoit le texte de ces extraits. Vérifie sa fenêtre, ses paramètres de génération et son tarif avant de le sélectionner. Le modèle principal reste utilisé pour les extraits contenant un bloc de raisonnement ou certains indices de flashback, secret, révélation ou trahison en français ou en anglais. La détection repose sur des mots clés. L’estimation de coût utilise les tarifs du modèle principal.

Un plafond journalier ou mensuel positif active le suivi local des appels de génération de VectTauri, hors RP et embeddings. Définis une réserve par appel en USD. Chaque appel doit tenir dans les plafonds avant son départ. Le coût communiqué remplace la réserve et peut la dépasser. La réserve reste comptabilisée si le prix manque. Les compteurs utilisent UTC et sont propres au compte sur cet appareil. Si Web Locks ou le stockage nécessaire sont indisponibles, les appels soumis aux plafonds sont bloqués. Ces limites locales ne garantissent pas le montant de la facture du fournisseur.

**Exemple de comptabilisation.** Avec **Daily limit** à `1`, **Monthly limit** à `15` et **Reserve per call** à `0.10` USD, un premier appel facturé 0,03 USD puis un second sans prix communiqué comptent pour 0,13 USD. Si le solde de la journée tombe à 0,08 USD, le prochain appel sera bloqué. Ces montants illustrent le calcul. Pour choisir ta réserve, mesure le coût de plusieurs fenêtres, y compris les plus longues. Laisse les deux plafonds à zéro pour désactiver le contrôle.

### EventBase extraction

**But :** régler comment le modèle EventBase transforme chaque fenêtre en événements.

| Réglage | Défaut | Usage |
|---|---|---|
| **Min importance to store** | 3 | Les événements notés en dessous sont jetés avant stockage. |
| **Max events per window** | 3 | Maximum d’événements par fenêtre (une scène de remplissage peut en donner zéro). |
| **Temperature** | 0,2 | Envoyée seulement si **Send temperature** est actif. |
| **Max output tokens** | 2048 | À augmenter si l’extraction échoue faute de tokens (modèles qui raisonnent). |
| **Extraction timeout (ms)** | 60000 | Durée maximale d’un appel de fenêtre. |
| **Adaptive timeout ceiling (ms)** | 0 | Active le délai adaptatif si le plafond dépasse le délai fixe. |
| **Timed-out windows to split per run** | 0 | Nombre de fenêtres expirées pouvant être reprises en deux appels chacune. |
| **Wait for each batch** | Off | Plus lent mais plus sûr : chaque lot est stocké avant l’extraction du suivant. Off : extraction et insertion en pipeline (~35 % plus rapide). |

### EventBase retrieval

| Réglage | Défaut | Usage |
|---|---|---|
| **Events per reply** | 10 | Événements injectés par réponse, après re-rank. |
| **Min importance to retrieve** | 1 | Les événements notés en dessous ne reviennent jamais. |
| **Similarity threshold** | 0 | Écarte les événements trop peu similaires. S’applique à toutes les recherches (Agent Mode et StoryArc compris). |
| **Injection format** | DenseText | **DenseText** (lignes compactes), **Compact JSON** (sans les champs vides ni l’indentation), **JSONArray** (tous les champs) ou **Summary only** (le minimum). |
| **Core facts to inject** *(VectTauri)* | 0 | Nombre d’événements épinglés injectés (0 à 30). `0` désactive Core Facts. |
| **Last retrieval** *(VectTauri)* | — | Bouton qui ouvre l’inspecteur de la dernière récupération. |

### Continuité du jeu de rôle

**Presence hints** indique quels personnages de la scène pourraient ignorer un fait privé. Le narrateur reçoit toujours ce souvenir. Le modèle peut donc encore révéler un secret. **Mark outdated events** signale les faits qui ont pu changer, par exemple le propriétaire d’un objet.

Les fils narratifs sont suivis dans les événements de la conversation. Dans le navigateur de base de données, écris `THREADS: Bo rembourse Ana` sur la promesse, puis `RESOLVED: Bo rembourse Ana` sur le remboursement. Quand le souvenir revient, il indique la résolution enregistrée. Un intitulé reformulé ne sera pas associé automatiquement. Pour une confidence, `INFORMED: Ana, Bo` précise qui a appris le fait parmi les noms de `CHARS`.

Le prompt intégré demande ces informations pendant l’extraction habituelle. Les anciens événements restent lisibles. Un prompt personnalisé doit demander lui-même les champs facultatifs (`informed_characters`, `resolved_threads`, `state_basis`, `evolution`, `sensory_detail`, `habit`) pour profiter de ces précisions. [Détails sur EventBase](Doc/features/eventbase.md) · [Audit et résultats des tests RP](Doc/HISTORIQUE-ET-ROADMAP.md)

### Options de continuité dans TauriTavern

Dans la vue **Advanced** de **ChatHistory**, le profil automatique, le budget par scène, les deux rappels, les indices d’état et l’évolution des personnages sont activés par défaut. Le partage entre blocs, les budgets partagé et adaptatif et la réduction des copies de lore restent facultatifs.

| Option | Effet |
|---|---|
| **Shared memory budget** | Vise 15 % du contexte pour la mémoire. Réserve la place du lore préparé, du récapitulatif, des faits épinglés et de Story State avant d’ajuster les résultats EventBase ; la chaîne StoryArc en fait partie et est coupée elle aussi, par lignes entières (tête et première ligne protégées). [Mesures et limites](Doc/HISTORIQUE-ET-ROADMAP.md). |
| **Adaptive memory budget** | Vise 8 % du contexte pour le bloc de souvenirs retrouvés, avec une cible maximale de 3 500 tokens estimés. Le premier souvenir reste entier même s’il dépasse la cible. Les faits épinglés et les récapitulatifs restent séparés ; avec le seul budget adaptatif, les chaînes StoryArc restent entières, et rejoignent le budget dès qu’un budget de scène/profil ou partagé s’applique. |
| **Shorten exact lore copies** | Remplace un résumé EventBase identique à une entrée LoreBase par une référence à cette entrée dans le prompt envoyé. Désactivé par défaut. |
| **Automatic context profile** | Choisit à chaque réponse le profil le plus proche de la limite d’entrée de TauriTavern et applique des plafonds temporaires par bloc. Activé par défaut. |
| **Scene-based memory budget** | Dimensionne la mémoire selon la place que le prompt laisse vraiment (mesurée sur la réponse précédente du chat) et selon la scène : plus de place quand le joueur rappelle un fil ou une date, qu’un personnage revient, qu’un nouveau lieu apparaît ou en tête-à-tête (les souvenirs que partagent les deux personnages passent alors en priorité), moins quand la scène continue. L’historique garde toujours au moins 60 % de la place libre. Avec les plafonds de scène/profil ou le partage, StoryArc est coupé lui aussi par lignes entières ; la tête et la première ligne restent entières (minimum protégé), même au-delà de la cible. |
| **Split memory between blocks** | Avec le budget selon la scène, répartit la place entre souvenirs retrouvés, résumé, épingles, Story State et lore selon le type de scène. Une part ne fait que baisser le réglage de chaque bloc, jamais l’augmenter, et retire des éléments entiers. StoryArc n’a pas de part propre : au finalize partagé, il reçoit la place que les autres blocs laissent, par lignes entières (tête et première ligne protégées). |
| **Recall open threads** | Une question sur une dette ou une promesse peut réserver une place à un fil encore ouvert parmi les souvenirs déjà retrouvés. |
| **Recall by date** | Une date unique comme `1620-06-15` donne la priorité à un événement de cette date dans le récit. Elle passe avant un fil ouvert. |
| **Quote exact words** | Quand ton message nomme quelque chose qu’aucun souvenir ne contient (« la clé en argent »), l’ancien message qui en parle est cité, deux au plus. Les mots exacts ne demandent aucun appel. |
| **Quote similar wording** | 0,8 par défaut. Si tes mots exacts ne sont nulle part, « la clé argentée » peut retrouver « la clé en argent » : jusqu’à 30 courtes expressions de tes anciens messages partent vers ton fournisseur d’embeddings, en une requête. 0 désactive. Query Tester montre les scores pour régler ce nombre. |
| **Character state hints** | Ajoute de courtes indications sur les évolutions d’état, les possessions et les relations. Le prompt intégré distingue aussi les croyances et les propos rapportés lors des prochaines extractions. |
| **Show stored events to the extractor** | Extraction consciente de la mémoire, **désactivée par défaut**. Avant chaque fenêtre, montre au modèle EventBase jusqu’à 6 événements déjà stockés proches (3 récents, 3 similaires). Il saute ce qu’ils contiennent déjà et relie un fait modifié à l’événement qu’il change (`updates`, schéma 1.7). Au rappel, le lien est lu : l’ancien événement est marqué `superseded_by`, le remplaçant est tiré dans le bloc simple, et StoryArc affiche son résumé. Aucun appel modèle en plus : une lecture de la base et quelques centaines de tokens par fenêtre. La relecture d’une plage s’en passe. Détails et méthode pour en juger : [EventBase](Doc/features/eventbase.md#memory-aware-extraction). |

Avec **Scene-based memory budget**, le profil de groupe suppose que le joueur et au moins deux autres personnages connus apparaissent ou sont mentionnés dans les six derniers messages du récit. Avec **Split memory between blocks**, le résumé, Story State et EventBase disposent alors chacun de 25 % du budget mémoire ; StoryArc n’a pas de part propre et reçoit au finalize la place laissée par les autres blocs, par lignes entières. Le profil de retrouvailles réserve 45 % à EventBase et 20 % à Story State quand un personnage déjà rencontré revient après au moins vingt messages d’absence. Un rappel explicite reste prioritaire.

Les deux rappels partagent une place et demandent au moins deux résultats. Ils ne s’appliquent pas à une recherche croisant plusieurs conversations. Les anciens enregistrements sans empreintes vérifiables ne sont pas promus. Les indications sur l’état reposent sur les événements indexés, et non sur une fiche psychologique permanente.

Dans **Action → Backend health → Model usage**, consulte les appels, les tokens et les coûts que le fournisseur a communiqués pendant la session. Une fraction comme `2/5` signifie que seuls deux appels sur cinq ont fourni le chiffre. Un coût absent reste inconnu.

### Mémoire par personnage et par univers

Ouvre **ChatHistory → Memory profiles**. Sélectionne un personnage ou un livre actif, coche **Use a custom profile here**, règle le nombre de souvenirs, leur importance minimale et les options de rappel, puis valide avec **Save**. Pour supprimer un profil, décoche la case et enregistre. Les réglages généraux restent disponibles pour les autres chats.

Le personnage qui répond a priorité, puis le premier livre actif ayant un profil dans l’ordre de LoreBase. Dans un groupe sans personnage désigné, seuls les livres s’appliquent si plusieurs personnages sont actifs. Les profils suivent le nom du fichier avatar et le nom du livre. Après un renommage, l’ancienne ligne reste accessible sous **Inactive**. Ces préférences modifient la préparation des réponses et ne changent ni la collection ni le modèle d’extraction.

Dans **ChatHistory → Advanced**, deux options sont disponibles pour les réponses RP.

- **Preview memory before replies** suspend la génération après la recherche. Vérifie les souvenirs, le résumé, les faits épinglés, l’état de l’histoire et les extraits LoreBase, puis ferme la fenêtre pour continuer. Les appels de recherche ont déjà eu lieu. TauriTavern peut encore modifier le prompt pendant le traitement de World Info.
- **Compress older StoryArc events** retire les détails séparés de lieu et de date après 100 messages. Après 500 messages, la cause est aussi omise, sauf pour les recherches de cause ou de chaîne. Les résumés, résultats, positions et avertissements restent présents. Les événements importants (8 ou plus), ceux avec un statut de fil ou un public enregistré et les fenêtres invérifiables conservent leurs détails. Aucun événement stocké n’est réécrit.

**Character state hints** suit les changements de sentiment explicitement observés dans la branche active, en tenant compte du sens de la relation. **Presence hints** indique les personnages susceptibles d’ignorer un événement. StoryArc précise aussi qui a reçu une information privée et conserve les détails de ces événements pendant la compression. Ces indications guident le modèle sans garantir le secret d’une information qu’il reçoit. Quand les dates d’une même relation reculent, les indices émotionnels signalent un flashback possible et écartent ce souvenir du calcul des changements présents. Sans date lisible, ils suivent l’ordre des messages.

Après une réponse, ouvre **Action → Diagnostics → Context → Review story** pour consulter les connaissances par personnage parmi les 100 événements vérifiés les plus récents. Sous **Who knows this memory?**, sélectionne un événement et les personnages informés. **Save audience** modifie le souvenir et peut entraîner une facturation d’embedding. Décocher tout retire le public privé. **Compare by meaning** compare à la demande jusqu’à huit souvenirs et seize extraits de World Info via les embeddings. Les changements de canon suggérés restent à vérifier, car une évolution peut être légitime.

### Évolution des personnages

Vérifie **ChatHistory → Advanced → Character evolution** pour les prochains événements. Sur une rupture de comportement, le modèle d’extraction peut relever le personnage, son comportement passé et nouveau, le déclencheur, sa motivation, ses convictions, un traumatisme ou un conflit intérieur. Il doit se limiter aux éléments explicites de la scène. Les changements durables et les rédemptions peuvent actualiser la dernière évolution connue. Les réactions temporaires, mensonges, contraintes et ruptures inexpliquées restent liés à leur scène. Une rupture sans cause connue ne déclenche aucune correction automatique.

Dans **Action → Diagnostics → Context → Review story**, consulte **Character evolution** et filtre par nom. Le champ de personnalité de la fiche active, quand il est disponible, sert de référence en lecture seule. La chronologie utilise les événements vérifiables de la branche active. Les événements privés, suppositions et récits rapportés sont exclus. Un retour à une date antérieure est signalé comme flashback possible. En l’absence de date, l’ordre du récit prévaut.

Lorsqu’un souvenir pertinent est retenu, EventBase ou StoryArc peut y joindre un rappel pour deux personnages au maximum par bloc, de 430 caractères chacun au plus. L’option est activée par défaut. Elle augmente la taille du prompt intégré et éventuellement les tokens de sortie, sans appel dédié. Les anciennes extractions ne sont pas recalculées automatiquement. Une relecture volontaire de scènes importantes peut être payante. Les prompts personnalisés restent inchangés et doivent demander eux-mêmes les champs `state_basis` et `evolution`.

### Profils automatiques

Le réglage **ChatHistory → Advanced → Automatic context profile** est actif par défaut. Une limite d’entrée de 61 440 tokens sélectionne le profil 64k. Le calcul utilise la limite d’entrée disponible, donc une grande réserve de sortie peut faire passer au profil inférieur. À distance égale, le plus petit profil gagne. Sous 8k les plafonds diminuent proportionnellement.

| Profil | EventBase | LoreBase | Résumé | Core Facts | Story State |
|---|---:|---:|---:|---:|---:|
| 8k | 500 | 800 | 300 | 200 | 200 |
| 16k | 1 000 | 1 500 | 600 | 300 | 300 |
| 32k | 2 000 | 3 000 | 1 000 | 500 | 500 |
| 64k | 3 500 | 6 000 | 2 000 | 800 | 800 |
| 128k | 6 000 | 12 000 | 3 500 | 1 500 | 1 500 |
| 256k | 9 000 | 12 000 | 5 000 | 2 000 | 2 000 |
| 512k | 12 000 | 12 000 | 6 500 | 2 500 | 2 500 |
| 1M | 15 000 | 12 000 | 8 000 | 3 000 | 3 000 |

Les profils 256k, 512k et 1M correspondent à 262 144, 524 288 et 1 048 576 tokens. Ils privilégient l’historique et gardent le plafond de LoreBase à 12 000 tokens. Une limite d’entrée de 1 000 000 tokens sélectionne aussi le profil 1M.

Ces cibles en tokens estimés remplacent le calcul standard des budgets partagé et adaptatif pour cette réponse. Les réglages enregistrés restent intacts. Un plafond existant plus bas, par exemple celui de LoreBase, reste applicable. Avec le budget par scène, le total suit aussi la limite de la scène. Si le partage par scène est actif, chaque bloc garde la plus petite des deux cibles. Le premier événement et la tête + première ligne StoryArc restent protégés (comme le dernier récapitulatif et le premier pick LoreBase) : ces minima restent entiers même au-delà de leur cible et leurs dépassements sont comptés et journalisés ; les autres lignes StoryArc sont coupées entières. Sans plafond de scène/profil ni budget partagé, StoryArc reste inchangé.

### Suivi du RP et des relations

Ouvre **Action → Diagnostics → Context**. Sous le rapport de contexte, **Roleplay review** propose cinq outils. Le champ de recherche filtre le résultat par nom, numéro de message, date ou mot du résumé.

| Commande | Utilisation |
|---|---|
| **Review story** | Lit la collection active et vérifie les empreintes des messages de la branche courante. Sur les 100 derniers événements vérifiés, affiche les changements de relation, les témoins, les connaissances, la chronologie, les fils à reprendre et les conséquences possibles. |
| **Check lorebooks** | Compte les entrées des livres liés au chat, les sélections inactives ou manquantes, les textes longs, les copies exactes et les suggestions. Les livres impossibles à lire sont exclus et comptés. |
| **Count block tokens** | Demande au tokenizer de l’hôte de compter séparément les blocs de la dernière génération et le texte World Info disponible. Les blocs peuvent se chevaucher ou subir un dernier ajustement. |
| **Token history** | Affiche les 20 dernières générations du chat, la proportion du budget utilisée, les résumés identiques à ceux du tour précédent et le gain estimé des copies raccourcies. Une répétition peut être utile. |
| **Compare by meaning** | Sur demande, compare jusqu’à 8 résumés et 16 passages World Info avec le fournisseur d’embeddings configuré. Le résultat donne les positions et la similarité cosinus à partir de 0,88. Deux affirmations opposées peuvent être très proches. Aucun texte n’est supprimé. |

**Confidentialité.** Compare by meaning peut envoyer des extraits de RP au fournisseur configuré et entraîner des frais. La comparaison ne démarre que si tu appuies sur le bouton. VectTauri garde en mémoire les textes nécessaires au dernier rapport et un historique de consommation sans extraits. Changer de chat ou recharger efface ces données du diagnostic.

**Relationship note** permet de saisir un personnage et la personne concernée. Clique sur **Load pair**, indique ce que le premier personnage ressent, puis utilise **Save relationship**. Le sens inverse reste indépendant. **Remove relationship** retire la ligne correspondante. Ces écritures modifient Story State. Lorsque Story State est désactivé, la note reste enregistrée et n’entre pas dans le prompt. Un changement de chat, une modification concurrente ou un dépassement de capacité bloque la sauvegarde.

Dans **ChatHistory → Advanced**, **Character state hints** peut indiquer au modèle le sens d’une relation et les personnes explicitement informées au moment d’un événement. Ces indices supplémentaires exigent une observation vérifiée sur la branche courante. Les formulations reconnues sont limitées au français et à l’anglais. Une présence ou une mention ne suffit pas pour conclure qu’un personnage connaît un secret.

Voir le [bilan des tests RP et des limites dans TauriTavern](Doc/HISTORIQUE-ET-ROADMAP.md).

### Gestionnaire de contexte

Après une réponse, ouvre **Action → Diagnostics → Context**. Chaque barre indique la part de la limite d’entrée. Le profil appliqué figure dans le détail du budget lorsqu’un bloc mémoire a été envoyé. Le rapport reste en mémoire pour la conversation active. Il disparaît au changement de chat ou au rechargement. Aucun appel de modèle supplémentaire.

- **Auto** utilise directement la limite d’entrée transmise par TauriTavern, sans retirer une deuxième fois la réserve de sortie.
- **8k, 16k, 32k, 64k, 128k, 256k, 512k, 1M** simulent une fenêtre. À 64k, avec 4 096 tokens réservés à la réponse, il reste 61 440 tokens pour l’entrée. Pour un prompt de 50 000 tokens, la marge simulée est de 11 440 tokens. La simulation ne modifie ni le modèle ni ses réglages.
- **EventBase and World Info** apparaît si le résumé d’un souvenir retenu partage une phrase avec le texte World Info communiqué par l’hôte. Le numéro indique le rang de pertinence du souvenir retenu. Les phrases répétées sont comparées après normalisation des mots. Les formulations proches partagent au moins 80 % des mots distincts du plus grand ensemble, avec au moins huit mots distincts dans le résumé. Vérifie les négations et les changements de situation. Ces avertissements ne retirent aucune mémoire. Le rapport conserve uniquement les positions et le type de correspondance. La recherche porte sur les 100 premiers événements et les 200 000 premiers caractères de World Info.
- **Same fact** et **Possible changes to canon** comparent des affirmations simples en français et en anglais sur la vie ou la mort, le mariage, les capitales, la résidence, la propriété, la captivité, la conscience, la visibilité, la confiance et la loyauté. Par exemple, « Ana est en vie » et « Ana is alive » expriment le même fait. « Ana est morte » signale un changement possible. Vérifie la chronologie avant toute correction. Cette analyse locale se limite aux faits reconnus dans le texte World Info disponible pour la réponse.
- **Shorten exact lore copies** agit uniquement sur les messages système de Chat Completion. Le bloc EventBase doit être identifiable et contenir une ligne `summary:` identique au texte complet d’une entrée sur une ligne dans un bloc VectLorebook. La référence doit économiser au moins 32 octets. Les autres champs restent en place. Les approximations et les conflits ne déclenchent jamais cette réduction. Les diagnostics indiquent séparément le gain estimé après assemblage. Les budgets et les compteurs de l’hôte peuvent encore refléter le prompt initial.
- **Memory budget (bytes)** apparaît quand un budget mémoire s’est appliqué à la dernière réponse (carte après **Scene memory budget** ; absente sinon). Elle donne le total réel et le budget total, le dépassement total, la source (`scene-profile`, `scene-split`, `scene`, `shared`, `adaptive`, `none`), et par bloc — EventBase / StoryArc, Recent memory, Core Facts, Story State, LoreBase picks — les octets UTF-8 réels contre le cap/cible, le dépassement, les blocs écartés (`dropped`) et les minima protégés au-dessus de la cible (`Protected over target`). Une pastille résume `Within budget`, `N blocks over`, `N B over total` ou `No budget applied`. Les chiffres viennent de `contextReport().memoryBudget` (instantané de la réponse, avant compression du lore) et les mêmes montants sont journalisés en lifecycle (`[MemoryBudget]`) avec les coupes par bloc (`[StoryArc]`, `[Core Facts]`, `[StoryState]`, `[Summarizer]`, `[EventBase]`). Aucun coût USD n’y figure.
  Limites : les minima protégés (premier événement, tête + première ligne StoryArc, dernier récapitulatif, premier pick LoreBase) peuvent dépasser un cap ou le total et restent entiers — c’est compté et journalisé, pas un plafond dur absolu ; les octets EventBase incluent framing, RAG et XML alors que le cap porte sur le corps ; un bonus de forte correspondance peut dépasser le total ; LoreBase n’a pas de compteur d’écartés ; les chiffres précèdent la compression du lore. Aucun essai réel TauriTavern/Qdrant n’a validé ces bornes.
- **Host breakdown** reprend les données disponibles pour la dernière génération. Un tiret indique une valeur indisponible. Les valeurs précédées de ≈ sont estimées à trois octets UTF-8 par token. Cette approximation dépend de la langue et du tokenizer.
- **VectTauri before World Info scan** détaille les blocs préparés avant le traitement final par l’hôte. LoreBase peut déjà figurer dans World Info et les souvenirs dans l’historique. N’ajoute pas ces chiffres au total du prompt.

Si le prompt dépasse la limite, compare d’abord le poids du lore et des souvenirs. Pour alléger le lore, ajuste **WorldInfo → Lore budget**. Pour réduire les souvenirs, baisse **ChatHistory → Events per reply**. Si tu désactives le profil automatique et le budget par scène, tu peux essayer **Shared memory budget** ou **Adaptive memory budget**. Les cibles affichées restent indicatives, même lorsque ces options sont désactivées.

### EventBase re-rank weights

Quatre poids, enregistrés pour totaliser 1 : **Cosine** (similarité, 0,55), **Importance** (0,20), **Persist** (bonus pour ce qui comptera plus tard, 0,15), **Recency** (fraîcheur, 0,10). **Reset to defaults** les rétablit.

### EventBase extraction prompt

Le prompt complet envoyé pour chaque fenêtre. Vide : prompt intégré (adapté au tokenizer CJK choisi). `{{text}}` marque l’extrait du chat, `{{maxCount}}` le plafond d’événements. **Reset to default** revient au prompt intégré.

### Story State *(VectTauri)*

Voir [Story State](#story-state).

---

## Page AutoSync

### Auto-sync

Si une extraction avec chevauchement échoue, les fenêtres voisines peuvent couvrir 100 % des messages sans avoir lu la transition manquante. **Backend health → Check coverage** liste cette fenêtre séparément. **Retry failed windows** permet de la reprendre après confirmation. Ce suivi s’applique aux nouveaux échecs enregistrés avec chevauchement.

Le statut vérifie toutes les fenêtres complètes de la plage suivie. **Keep up from here** exclut les messages antérieurs au point de départ choisi. **Action → Sync chat** permet de vérifier les lacunes antérieures quand le statut est incomplet. Deux messages identiques du même auteur sont distingués par leur rang d’apparition. Lors d’une reprise sur une ancienne collection, les répétitions sans preuve de lecture distincte peuvent nécessiter une nouvelle extraction.


**But :** garder la collection du chat à jour sans y penser.

| Réglage | Usage |
|---|---|
| **Auto-sync this chat** | Extrait les événements des nouveaux messages. Le chat doit avoir été vectorisé une fois. |
| **Auto-sync new chats** | Coupé par défaut. Au premier envoi dans un nouveau chat sans collection, la lecture démarre au message d’accueil. Une branche ou un checkpoint conserve son choix manuel. |
| **Auto-sync window** | Tours de chat par extraction (un tour = votre message et sa réponse). |
| **Toast on extraction** | Toast à chaque nouvelle fenêtre. |
| **Progress window** | Affiche la progression pendant l’auto-sync. |

La ligne d’état indique : pas de chat ouvert, pas encore vectorisé, en pause (VectTauri éteint), désactivé pour ce chat, à jour, en retard, ou chat plus court que ce qu’EventBase a lu. Le dernier tour attend d’être stabilisé avant lecture (pour ne pas lire une réponse qu’on va encore *swiper*) : avec Ghosting actif, c’est la réponse elle-même qui attend cette lecture avant de composer son prompt (voir [Ghosting](#ghosting)). Après une suppression en fin de chat, les événements des messages supprimés sont nettoyés dès la suppression, avec ou sans auto-sync (voir [Retour à un ancien point du récit](#retour-à-un-ancien-point-du-récit)). Si le nettoyage est refusé (suppression au milieu du chat ou résumé qui remplace des messages), la page AutoSync affiche un avertissement avec le nombre d’événements conservés tant que le refus s’applique (voir [Retour à un ancien point du récit](#retour-à-un-ancien-point-du-récit)).

**Collection in use here** : la collection qu’EventBase lit et écrit dans ce chat, quand plusieurs sont verrouillées dessus. Les autres restent intactes.

### Summarizer Injection

Chaque prompt reçoit les N derniers événements exploitables, indépendamment de leur score de recherche. Ils suivent l’ordre du chat. L’étiquette « recorded at msg 42 » indique le dernier message de la fenêtre enregistrée, en comptant à partir de zéro. Plusieurs événements peuvent partager cette position, y compris lors d’un retour en arrière dans le récit.

| Réglage | Défaut | Usage |
|---|---|---|
| **Inject recent events** | Off | Active la fonction ; force l’auto-sync à une fenêtre d’1 tour. |
| **Events to inject** | 15 | Nombre d’événements récents (1–50). |
| **Max size (chars)** | 10000 | Plafond du bloc ; au-delà, les plus anciens sont retirés. `0` : aucun plafond. |
| **Full detail** | On | Ajoute les champs structurés (cause, résultat, personnages, lieux…). |

Prévisualisation : **Action → Summarizer preview**.

### Ghosting

**But :** économiser des tokens. Les anciens messages **que EventBase a déjà lus** sortent du prompt envoyé ; leurs événements les remplacent. Nécessite Summarizer Injection.

| Réglage | Défaut | Usage |
|---|---|---|
| **Ghost vectorized messages** | Off | Active le ghosting. Le chat et son fichier ne sont **jamais modifiés** ; l’effet est recalculé à chaque tour. |
| **Messages kept verbatim** | 1 | Messages récents gardés tels quels. Plus bas = plus d’économie, mais vérifiez que le rappel suit. |
| **Take out in batches of** | 1 | Au-dessus de 1, attend qu’autant de messages puissent sortir et les retire ensemble : le début du prompt reste identique plusieurs tours, ce qui profite au cache de prompt (DeepSeek, OpenAI). |

**Ce qui décide du retrait :** le message sort quand EventBase l’a **lu**, c’est-à-dire quand ses événements sont dans la collection — pas quand il a été vectorisé. Le contrôle se fait **message par message**, à chaque tour : un *Regenerate*, ou la suppression d’une réponse, ne renvoie donc plus tout le chat. Restent dans le prompt un message **modifié après** avoir été lu, un résumé, et un message de prompt qui ne reprend aucun message du chat. Sur un chat de 2 600 messages, ce contrôle coûte environ 120 ms par tour.

**Démarrage d’un nouveau chat.** Si l’hôte signale la création du chat avec son identifiant, la longueur de l’accueil ne bloque pas le démarrage. Sinon, le chat doit compter au maximum quatre messages au moment de l’envoi. Cette vérification protège les anciennes conversations contre une vectorisation payante imprévue. Une réponse rapide ne fait plus perdre l’éligibilité.

Si le backend vectoriel est indisponible, la page **AutoSync** indique la prochaine tentative. VectTauri vérifie à nouveau le backend après des délais successifs de 5, 15, 45 et 120 secondes. Ensuite, le prochain envoi de l’utilisateur relance la vérification. La reprise reste valable dans le chat ouvert, même après le quatrième message. Changer de chat ou couper l’option annule l’attente. Au retour du backend, VectTauri crée la collection et lit les fenêtres complètes depuis le début, en respectant le délai de stabilisation du dernier tour. Les vérifications du backend ne sollicitent pas le modèle d’extraction.

Une collection existante dont l’auto-sync est coupé reste désactivée. Si une erreur de configuration du modèle a suspendu l’extraction, corrige d’abord les réglages EventBase puis réactive **Auto-sync this chat**.

**Le prompt attend l’auto-sync :** avec Ghosting actif, la réponse attend la lecture de l’auto-sync (au plus le **Retrieval timeout**, page Core). Auto-sync retient le dernier tour pour ne pas lire une réponse que vous allez encore *swiper* ; l’attente laisse cette lecture finir, et le tour qui vient d’être lu peut alors sortir du prompt. Le dernier tour reste toujours mot pour mot, puisqu’il n’est pas encore lu. Au-delà du délai, la réponse part quand même, les messages non encore lus restant dans le prompt, avec une ligne dans la console. L’auto-sync ne tourne plus qu’**une fois à la fois** : la course de la réponse et celle des événements du chat rejoignent la même.

**L’empreinte d’un message ignore le balisage :** elle ne compte que le **nom et les mots**. Les commentaires HTML et toutes les balises avec leurs attributs sont retirés, les suites d’espaces comptent pour une. Refaire une image (`mvu-helper`) ou changer de fond (`galgame-companion`) dans une vieille réponse ne change donc plus son empreinte : le message reste lu, le ghosting continue de l’écarter et Vectorize ne le recompte pas comme non lu. Modifier les **mots** après la lecture, si, compte comme non lu. Les empreintes entières enregistrées avant restent acceptées partout : le journal des fenêtres, le compteur de messages non lus, la marque d’auto-sync, le ghosting et la relecture d’une plage. Ce que VectTauri écrit maintenant utilise la nouvelle empreinte.

Les messages que World Info doit scanner sont toujours conservés, pour que les déclencheurs par mots-clés continuent de fonctionner. Les résumés d’une extension qui se déclare comme *message source* (voir l’API publique) ne sont jamais retirés.

---

## Page WorldInfo : LoreBase et Entity-Lore

### LoreBase

**But :** au lieu de déclencher une entrée de lorebook dès qu’un mot-clé apparaît, LoreBase laisse un modèle **choisir les entrées utiles à la réponse**, et envoie seulement celles-là. Nécessite **Qdrant** et le modèle d’embedding de VectTauri.

**Mise en route :**

1. Configurer la carte **LoreBase model** : son avertissement indique ce qui manque.
2. Dans **Choose entries**, utilise **Tick suggested** pour cocher les entrées proposées parmi les résultats filtrés. Si des cases sont déjà cochées, termine ou annule cette sélection avant de demander des suggestions. Vérifie les propositions puis clique sur **Turn on**. Les suggestions locales évitent notamment les constantes, les scripts, les déclencheurs complexes et les entrées longues. Elles ne changent aucune activation avant validation.
3. Activer **Use LoreBase** : VectTauri propose d’écrire les clés et vecteurs des entrées ; une fois les clés écrites, le livre se verrouille sur votre chat.

**Carte LoreBase books** — les lorebooks chargés par ce chat, avec pour chacun le nombre d’entrées choisies, l’état des clés et vecteurs, et où il est verrouillé.

| Élément | Usage |
|---|---|
| **Use LoreBase** | Off : chaque entrée se déclenche par ses clés, comme d’habitude. Les sélections sont conservées. |
| **Choose entries** | Écran de sélection : livre, filtres et recherche, catégories, liste des entrées avec pastilles d’état, éditeur de clés **et de description**, plusieurs **sélections** par livre (renommables), verrou **sur ce chat** ou **sur ce personnage**. Détails : [Doc/features/lorebase.md](Doc/features/lorebase.md). |
| **Entries at once** | Entrées dont les clés sont écrites en parallèle (1–8). |
| **Generate keys / Generate vectors / Generate all** | Écrit ce qui manque. |
| **Delete all** | Supprime toutes les clés et vecteurs LoreBase et désactive LoreBase. Les clés éditées à la main sont perdues. |
| **Add a lorebook** | Ajoute un livre à ce chat ou à ce personnage. Les livres ajoutés au chat ne se chargent que dans ce chat, et seulement quand LoreBase est actif. |

**Les clés et la description d’une entrée :** un seul appel du modèle LoreBase écrit les deux. La **description** est une ligne qui dit ce qu’est l’entrée et quand une réponse en a besoin ; **High Accuracy** la lit à côté du titre et des clés, ainsi que les personnages présents dans la scène. Elle est éditable à la main dans l’écran de sélection, et **Regenerate keys** remplit les deux cases. Une entrée écrite sans description n’en a pas : le champ reste vide.

**Fast and Cheap s’arrête au premier refus :** les entrées que Jev note pareil sont envoyées dans l’ordre de la recherche, et le remplissage s’arrête à la première entrée qui ne tient pas dans le Lore budget — au lieu d’en sauter une et de continuer. **High Accuracy** garde son comportement : il saute une entrée qui ne tient pas et essaye la suivante. Sur le banc d’essai de l’auteur, la précision de Fast and Cheap passe de 0,583 à 0,679, pour 394 tokens de moins par réponse.

**Exporter et importer un livre entier :** sur la ligne d’un lorebook dans le [Database Browser](#database-browser), **Export** (icône flèche, *« Export the lorebook with its keys, vectors and selections »*) écrit **un seul fichier** `<livre>-lorebook.vectfox.json` contenant le lorebook de TauriTavern, ses clés et descriptions, ses vecteurs et ses sélections — **sans leurs verrous**. **Import a collection** relit ce fichier : après une confirmation qui nomme ce qu’il écrit et ce qu’il remplace, il écrit le lorebook par-dessus celui du même nom — en gardant ses liens aux personnages, aux chats, à la persona et à la liste globale, ou en le créant s’il n’existe pas — puis ajoute ses sélections (un nom déjà pris est numéroté, « Harbor Atlas 2 »), puis écrit les clés et les vecteurs comme leurs imports le font. Les lignes **keys** et **vectors** gardent leurs propres **Export** et **Import**.

![Une entrée dans l’éditeur World Info de TauriTavern : titre, mots-clés et contenu](image/lorebook-entry.webp)

**La sélection importée est verrouillée sur le chat** quand le chat ouvert charge ce livre, qu’il n’utilise encore aucune de ses sélections et que le fichier n’en contient qu’une : LoreBase s’en sert alors ici. Quand le chat utilise déjà une sélection, la sienne garde son verrou et celle importée arrive verrouillée nulle part ; quand le fichier en contient deux ou plus, aucune n’est mise en use. La confirmation et le toast disent dans quel cas on est.

**Carte LoreBase model :**

| Réglage | Usage |
|---|---|
| **Accuracy** | **Fast and Cheap [Jev]** (défaut) : Jev, un modèle de décision, note chaque entrée en moins d’une seconde pour une fraction du coût ; les entrées notées au-dessus de 0,25 partent entières, meilleures d’abord, dans le Lore budget, et le remplissage s’arrête à la première entrée qui n’y tient pas. Au-delà de 100 entrées choisies, une recherche vectorielle trouve d’abord les 100 à soumettre à Jev. **High Accuracy** : le modèle LoreBase choisit les entrées lui-même, lisant leur titre, leurs clés, leur description et les personnages de la scène, et les envoie entières dans le Lore budget. Choisir une Accuracy règle aussi ses valeurs de Pick limit et Lore budget. |
| **Keys and picks / Keys** | Fournisseur et modèle LoreBase, qui écrit les clés et la description de chaque entrée (et choisit en High Accuracy). Testé sur GPT-6 Luna. |
| **Pick limit** | Nombre maximum d’entrées choisies par réponse en High Accuracy (défaut 6). |
| **Lore budget** | Tokens maximum envoyés par réponse (défaut 4000). |
| **Call timeout (ms)** *(Advanced)* | Temps laissé au modèle LoreBase et à Jev pour répondre (défaut 30 000 ms, de 5 000 à 300 000). Le **Retrieval timeout** s’y ajoute pour le choix complet. Un délai plus long aide les modèles locaux lents ; les clés (90 s) et le lorebook vivant (180 s) gardent leurs propres délais. |
| **Jev** | Profil OpenRouter ou Custom de Jev ; modèle `jev-latest`. |
| **Jev API key** *(VectTauri)* | Voir [Clé API Jev](#clé-api-jev). |
| **Vectors** | Le modèle d’embedding, réglé sur la page Core. |

**Le panneau de progression avance pendant l’écriture :** la barre bouge à chaque clé et à chaque vecteur écrit, et la ligne sous les pastilles nomme le livre et la phase — « Harbor Atlas: writing keys, 72 of 83 », puis « Harbor Atlas: vectorizing, 10 of 83 ». La pastille **Entries** ne compte, elle, que les entrées entièrement finies.

**Carte LoreBase tester :** ce que LoreBase a fait à chaque réponse de la session : entrées choisies et pourquoi (note de Jev, motif), ce qui a été envoyé, tokens comparés à ce que World Info seul aurait envoyé, entrées coupées par le budget. **Try a pick** simule un choix sur le chat ouvert sans envoyer de réponse. Conservé jusqu’au rechargement.

Dans le prompt, tout ce que LoreBase envoie est dans un bloc `<VectLorebook>`, chaque entrée dans une balise à son nom.

En mode de log **Verbose**, chaque choix de LoreBase journalise le taux de cache du prompt chez le fournisseur (tokens lus depuis le cache sur tokens envoyés).

Si **Vector Storage → Enabled for World Info** de TauriTavern est actif, VectTauri propose de le couper : il enverrait sinon en entier les entrées confiées à LoreBase. Tant qu’il reste actif, LoreBase reste éteint. Si c’est **Enabled for Chat** qui est actif, le check **Diagnostics → Checks → Vector Storage chat search** le signale : le même passé peut être injecté deux fois, sans que VectTauri coupe quoi que ce soit.

Guide complet : [Doc/features/lorebase.md](Doc/features/lorebase.md).

### Entity-Lore

**But :** écrire tout seul une entrée de lorebook pour chaque **personnage nommé** récurrent, à partir de ce que StoryArc sait de lui. LoreBase l’envoie quand une réponse en a besoin. Nécessite **StoryArc mode** et **Use LoreBase**.

Une entrée contient cinq sections : **[Identity]**, **[Personality]**, **[Background]**, **[Key events]**, **[Relationships]** (600 mots et 15 événements clés au plus, dans la langue de l’histoire). L’état du moment (où il est, ce qu’il porte, son humeur) n’y figure jamais. Les entrées vont dans un livre propre au chat, `VectFox NPCs - <nom du chat>`, chargé par ce chat uniquement.

| Réglage | Défaut | Usage |
|---|---|---|
| **Use Entity-Lore** | Off | Active la fonction. |
| **Write an entry for your persona** | On | Écrit aussi une entrée pour votre persona, dans le même livre de chat, à partir des événements qui le nomment. |
| **Write at** | 10 événements | Un personnage nommé reçoit son entrée quand ce nombre d'événements le citent (3–50). |
| **Catch up every** | 30 événements | Après ce nombre d’événements supplémentaires, l’entrée est mise à jour avec les événements écrits depuis sa dernière écriture (10–100). |
| **Run now** | — | Écrit toutes les entrées dues maintenant, après confirmation du nombre. |

Le modèle LoreBase vérifie d'abord les nouveaux noms : « Mira » et « Capitaine Reyes » ont une entrée, « le garde » non. « Reyes » et « Capitaine Reyes » donnent une seule entrée. Un nom déjà présent dans un lorebook du chat est relié à cette entrée au lieu d'en créer une seconde. Votre persona est traité comme un personnage nommé par défaut et reçoit son entrée à son tour ; décochez **Write an entry for your persona** pour le laisser de côté. Vos modifications manuelles d'une entrée sont conservées.

**Allow again / Disallow again :**

- **Allow again**, sur une ligne *Not a named character*, **nomme** le personnage : la vérification des noms n’est plus posée sur lui, et son entrée est écrite comme celle d’un personnage nommé. La marque reste sur l’entrée écrite, même après une suppression ou un livre recommencé à zéro.
- **Disallow again**, sur la ligne d’un nom que vous avez nommé, le lit **à nouveau comme non nommé**. Son entrée, si elle est encore dans le livre, est supprimée après une question en rouge — sa suppression, ses clés LoreBase et ses vecteurs compris. Une suppression ratée laisse l’enregistrement intact.
- Un nom **masqué** sur l’onglet **Entity** de StoryArc est **laissé de côté** par Entity-Lore : pas de ligne, pas dans le compte de **Run now**, pas dans la liste de l’API publique, jamais envoyé à la vérification des noms, jamais écrit ni rattrapé. Une entrée déjà écrite reste telle quelle.

**Chaque entrée écrite rejoint la sélection en usage :** une entrée écrite, rattrapée ou réécrite est ajoutée à la **sélection en usage dans ce chat** — y compris une entrée que vous aviez désactivée dans Choose entries, que l’écriture réactive. Un livre sans sélection en usage (par exemple retiré de LoreBase) reçoit la sienne, verrouillée sur le chat, et elle tient **toutes** les entrées que le livre contient : il revient ainsi entier. Un rattrapage ou une réécriture ajoute aussi le livre au chat si vous l’en aviez retiré. **Lock** laisse une entrée telle quelle. L’écran Choose entries, lui, ne perd plus une entrée écrite dans le livre pendant qu’il était ouvert.

Détails : [Doc/features/entity-lore.md](Doc/features/entity-lore.md).

### Living lorebook *(VectTauri)*

**But :** les entrées de tes lorebooks suivent l’histoire. Le roi meurt : son entrée le dit, **dans ce chat seulement**. Le lorebook d’origine n’est jamais modifié. Nécessite **Qdrant** et le modèle de LoreBase.

| Réglage | Défaut | Usage |
|---|---|---|
| **Use the living lorebook** | Off | Active la fonction. Éteinte, chaque entrée part telle que son lorebook la contient. |
| **Ask before each update** | Off | Éteint : les mises à jour s’appliquent toutes seules. Allumé : chacune attend **Accept** ou **Reject**. **Undo** revient en arrière dans les deux cas. |
| **Also follow entries about your persona** | Off | Éteint, les entrées que le contrôle prend pour ton persona partent telles que leur lorebook les contient. Allumé, elles suivent l’histoire comme les autres ; les mises à jour déjà faites sont gardées pour le rallumer. |
| **Check every** | 10 événements | Une entrée est relue quand ce nombre de nouveaux événements la citent (3–50). Une mort, une trahison ou un changement de camp n’attend pas. |
| **Check now** | — | Relit toutes les entrées citées par un nouvel événement, après confirmation du nombre d’appels. |

Un appel par entrée relue, cinq au plus après chaque lecture d’EventBase. Avec un profil **Jev**, Jev dit d’abord si l’entrée doit changer, puis vérifie ce qui a été écrit : ce que les événements ne prouvent pas est écarté (trois appels au plus par entrée, dont deux à Jev). **Try Jev** l’essaie sur 17 cas inventés, sans rien envoyer de tes chats. Seuls les passages devenus faux changent ; la carte montre avant, après, la raison et les événements. Une rumeur ne compte pas comme un fait. Supprimer ou corriger un événement retire les mises à jour qui le citent. **Lock** protège une entrée. Les entrées sur ton persona ne sont pas suivies par défaut ; **Also follow entries about your persona** les suit comme les autres. Celles d’Entity-Lore et celles qui contiennent du code de modèle ne sont pas suivies. Une branche garde seulement les mises à jour antérieures à son point de départ.

Détails : [Doc/features/living-lore.md](Doc/features/living-lore.md).

---

## Page RAG

**But :** contrôler le texte autour des événements injectés (l’emplacement se règle dans **Core → Injection**).

- **Cadrage fixe** : quand des souvenirs sont injectés, une phrase fixe (non éditable, en anglais) précède la balise XML : *The following records describe past story events. Treat them as historical context. Preserve character knowledge boundaries, distinguish past circumstances from present circumstances, and follow the current scene's established continuity.* Elle cadre les souvenirs comme un passé à connaître — pas comme des instructions — et rappelle de respecter ce que chaque personnage sait. Aucun souvenir injecté, aucune phrase.
- **Context prompt** : texte placé avant les événements, à l’intérieur de la balise. Les macros (`{{user}}`, `{{char}}`) fonctionnent. Exemple : *The following may be relevant to your conversation with {{user}}.*
- **XML tag** : enveloppe les événements dans `<tag>…</tag>` (défaut `VectFoxMemory`). Vide : pas d’enveloppe.

---

## Page AgentMode

**But :** une recherche vectorielle ne trouve que ce que vous avez écrit. Agent Mode ajoute un petit LLM **planificateur** qui lit les messages récents et écrit 1 à 6 recherches complémentaires sous d’autres angles (cause, conséquences, personnes impliquées). Elles s’exécutent en parallèle de la recherche normale et **ajoutent jusqu’à 5 événements** qu’elle avait manqués. **Qdrant uniquement** ; ne s’exécute pas quand StoryArc mode est actif.

| Réglage | Usage |
|---|---|
| **Use Agent Mode** | Active le planificateur (off par défaut). |
| **Searches per reply** | Nombre maximum de recherches écrites (chacune = un appel Qdrant par collection). |
| **Chat turns read** | Messages récents lus par le planificateur. Moins = plus rapide et moins cher. |
| **Planner model** | Provider et modèle ; vide = celui d’EventBase. Un modèle bon marché suffit. |
| **Max output tokens** | À augmenter pour un modèle qui raisonne. |
| **Planner timeout / Search timeout** | Délais du planificateur et de chaque recherche ; s’ajoutent au Retrieval timeout. |

Coût indicatif : ~0,0004 $ par tour sur GPT-6 Luna, ~2 s de planification.

---

## Page StoryArc

**But :** répondre aux questions sur le passé de l’histoire. StoryArc relie chaque événement à ceux qui l’ont causé ou qu’il prolonge, suit les **fils narratifs** dans l’ordre chronologique, et oriente (*route*) chaque message : une question sur le passé lance des recherches chronologiques le long des fils, au lieu d’une simple recherche par similarité. Nécessite **Qdrant**.

Exemple (capture de l’auteur de VectFox, en anglais) : une seule demande de raconter toute une histoire depuis le départ pour l’Atlantide. StoryArc retrouve la chaîne complète d’événements, éparpillée sur plus de 500 messages, dans l’ordre.

![Exemple StoryArc](image/story-arc-example.jpg)

Inutile d’activer Agent Mode en plus : StoryArc fait le même travail, en mieux.

| Réglage | Usage |
|---|---|
| **Enable StoryArc mode** | Active le mode : un petit appel LLM par message, sur le modèle de liens. |
| **Auto-link new events** | Actif par défaut : les nouveaux événements sont reliés au fil de la lecture, et une collection sans lien lance sa première passe automatiquement (coût estimé affiché, bouton Stop). Désactivé : la collection attend **Regenerate links**, qui montre le coût avant de commencer. |
| **Regenerate links / Relink all** | Trie d’abord les noms du chat (le modèle de liens juge lesquels sont des noms et lesquels sont des mots courants, 60 par appel ; l’entrée propose **Sort names only** pour ne lier aucun événement), puis décide les liens des événements qui n’en ont pas (ou de tous). La couverture indique combien sont décidés. Utile pour relier à nouveau, rattraper quand **Auto-link new events** est désactivé, ou trier à nouveau les noms après un changement de modèle. |
| **Events at once** | Événements décidés en parallèle (1–8, 3 par défaut, enregistré) par **Regenerate links**, les passes automatiques de liens et **Read again**. |
| **Block size** | Quelle part de l’histoire une question sur le passé lit (0,4–1,0). |
| **Max tokens** | Sortie maximale de chaque appel du modèle de liens, raisonnement compris (1 000–32 000). |
| **Link provider / Link model** | Le modèle qui écrit les liens, oriente les messages, choisit les fils et découpe les blocs. Prenez un modèle qui raisonne : un modèle trop faible relie trop lâchement. |
| **Journaux** | Détail console de StoryArc : règle de route de chaque tour. Réglé par **Action → Console verbosity** (Lifecycle, Verbose, Trace) et par les journaux ciblés de la page Action. |

Onglets de la page :

- **Main** : réglages ci-dessus.
- **LinkGraph** (*Story web*) : graphe interactif de tous les événements et de leurs liens. La recherche n’appelle aucun LLM. **Find links**, **Show all**, **Go back**, **Reload events**.

  ![Onglet LinkGraph : les événements du chat en points, les liens en traits](image/story-arc-linkgraph.webp)

- **Entity** : les noms du conte — **personnes**, **lieux** et **concepts** — avec leur nombre d’événements, le plus cité d’abord. Le menu en haut s’ouvre sur **All** ; **People**, **Locations** ou **Concepts** n’affichent qu’une catégorie. Les concepts viennent des événements au schéma 1.4 ou plus (les anciens événements y ont des thèmes : la liste le dit et indique les messages à relire). **Change category** place un nom dans une catégorie choisie, ou revient à celle de ses événements. **Fusionner** les noms d’une même entité ou en **masquer** un ; rien de stocké n’est modifié. **Start over** montre de nouveau tous les noms masqués, en gardant les fusions, et sa confirmation en rouge indique combien. Les noms entre guillemets restent tels que l’événement les a écrits. Un **mot courant** (*Master*, *home*…) fusionné dans un nom trouve ses événements sans être réécrit : trié par **Regenerate links**, il est listé à part (**Show everyday words**) et peut être basculé à la main (**This is a name** / **This is an everyday word**). Entity-Lore part des personnes seules, laisse de côté les noms masqués et affiche les mots courants fusionnés à une ligne. Fusions, catégories, mots courants et noms masqués sont conservés avec la collection, son export/import et la copie d’une branche. Détails : [Doc/features/story-arc.md](Doc/features/story-arc.md#entity).

  ![Onglet Entity : personnes, lieux et concepts du conte, avec leur nombre d’événements](image/story-arc-entity.webp)

![Le réglage Block size, qui règle la taille des blocs d’histoire](image/story-arc-block-size.webp)

**La ligne des liens** dit d’abord **combien d’événements sont décidés**, puis **combien ont des liens** : « 1911 of 1911 events decided, 1864 with links ». Un événement qui ouvre un fil de son propre est décidé sans lien, il n’est donc pas inachevé.

**Vider une recherche** remet la liste là où elle était : l’onglet **Entity** de StoryArc, la liste **Characters** d’Entity-Lore, **Choose entries** de LoreBase et le **Chunk Visualizer** du Database Browser reviennent à la page qu’ils montraient, et les deux derniers à leur nombre de lignes affichées et à leur position de défilement. Une recherche de seulement des espaces ne compte pas comme une recherche. Changer de livre, de catégorie, de filtre, d’ordre, de chat, de catégorie d’entité ou de **Show hidden** repart de zéro.

---

## Page PublicAPI

Sous **Development**.

- **Request mark** : ajoute une marque aux requêtes LLM de VectTauri, pour qu’un traqueur d’usage les reconnaisse. Off par défaut ; à activer seulement si une extension le demande.
- **Other extensions** : vos réponses aux extensions qui ont demandé à modifier les données VectTauri depuis le chargement. Chaque ligne est active après *Allow* et inactive après *Deny* ; décochez pour refuser tout de suite, recochez pour être redemandé.
- **Suppress all warnings** : plus aucune question, toute extension peut alors modifier et supprimer les données. À utiliser avec prudence.

---

## Vectorize Content

Ouvert par **Action → Vectorize content**. **But :** lire un chat entier (ou une partie) dans une collection.

**Source :**

- **This chat** : le chat ouvert.
- **A chat file** : un fichier `.jsonl` (archive ou autre chat), via **Choose file** ou par glisser-déposer. Il devient une collection d’archive (`vf_archiveevent_...`) verrouillée sur aucun chat : activez-la dans chaque chat qui doit la lire.

**Options :**

| Réglage | Usage |
|---|---|
| **Window size** | De 2 à 64 messages par fenêtre logique (défaut 2). |
| **Window overlap** | Chevauchement entre fenêtres, pour ne pas couper un événement à cheval. |
| **Windows at once** | Fenêtres extraites en parallèle (1–8). 1 : le plus sûr (offre gratuite, GPU local). 5–8 : le plus rapide (fournisseur cloud payant), au risque de limites de débit. |
| **Start from message / End at message** | Plage à lire. `1` lit depuis le début ; vide lit jusqu’à la fin. |
| **Read windows already read again** | Relit chaque fenêtre de la plage, en **remplaçant** ses événements (et leurs liens StoryArc). Pour corriger une partie lue avec un mauvais modèle ou un panneau d’état pris pour du récit. |
| **Text cleaning / Patterns** | Nettoyage du texte avant lecture. |

### Reprendre une extraction interrompue

1. Dans **ChatHistory → Advanced**, règle **Extraction timeout (ms)**. Pour un modèle lent, essaie par exemple `120000` avec **Adaptive timeout ceiling (ms)** à `300000`. Le délai s’adapte à 1,5 fois la durée maximale des huit derniers appels EventBase réussis ou expirés du même fournisseur et modèle, entre ces deux bornes. Un plafond nul ou inférieur au délai fixe désactive cette adaptation.
2. **Timed-out windows to split per run** limite le nombre de fenêtres à fractionner par exécution. La valeur par défaut `0` conserve les réessais habituels. Avec `1`, une première partie de plusieurs messages qui expire peut être réessayée en deux appels facturables. Chaque moitié doit réussir avant enregistrement. Aucun fractionnement récursif ou pendant l’attente d’une réponse RP. Une fois le quota épuisé, les autres fenêtres admissibles qui expirent restent inachevées.
3. Ouvre **Action → Backend health → Check coverage**. La couverture mesure les messages lus dans la collection active, y compris les fenêtres sans événement. **Read, no memory kept** liste les passages lus dont aucun souvenir n’a été gardé, avec leurs premiers mots, sans appel de modèle. **Retry failed windows** propose de relire après confirmation les fenêtres en échec encore identifiables. Les passages ambigus ou modifiés sont laissés de côté. Les anciennes fenêtres en échec ne conservent pas leur ordre d’origine. Pour les reprendre, vérifie la plage dans **Vectorize Content** avant de la relire. Les derniers messages peuvent aussi attendre la prochaine fenêtre complète.
4. **Model usage** regroupe les appels LLM de VectTauri par fournisseur et modèle et affiche les 100 derniers appels de la session, leur durée et leur résultat. Une réponse du fournisseur peut encore être rejetée à la validation. Le coût affiché couvre uniquement les montants communiqués. Les compteurs et l’historique disparaissent au rechargement ou avec **Reset counters**.

### Prévoir les appels et leur coût

Dans **Vectorize Content → Vectorize**, clique sur **Estimate full read** avant de démarrer. Cette action lit les métadonnées disponibles et mesure la plage sélectionnée au format d’une lecture complète. Elle n’écrit aucun événement. La capacité RP affichée correspond à l’entrée autorisée par TauriTavern lors de la dernière génération. Le modèle d’extraction est celui choisi dans **Core → EventBase model**.

- **EventBase context override** accepte la fenêtre totale de l’extracteur en tokens. Laisse 0 pour utiliser le catalogue quand il est disponible. Un profil personnalisé peut ne publier aucune capacité. Si ton fournisseur annonce 1 000 000, indique exactement `1000000`. La valeur manuelle reste enregistrée pour EventBase. Revois-la en changeant de modèle.
- **EventBase input target per call** vise une taille d’entrée pour chaque appel, instructions et extrait compris. Tous les appels réservent séparément **ChatHistory → Advanced → Max output tokens**. Avec 1 000 000 de contexte et 8 192 de sortie, il reste au maximum 991 808 tokens avant les frais de formatage de l’API. Une cible de 16 000 peut suffire pour des extraits courants. Cette cible ne modifie ni les 64k du modèle RP ni sa réponse.
- Avec les deux réglages à 0, l’extraction garde le découpage historique. Une valeur positive active le comptage pendant l’extraction, y compris en synchronisation automatique. Le tokenizer de l’hôte mesure le texte nettoyé et les instructions. Le tokenizer du fournisseur peut différer. En cas d’indisponibilité, le calcul de secours repose sur trois octets UTF-8 par token et l’aperçu le signale.
- Pour réduire les appels sur de courts messages, augmente progressivement **Window size** pour une nouvelle collection. Les fenêtres déjà enregistrées gardent leurs limites. Le découpage fractionne les fenêtres trop longues entre messages entiers. Un message isolé peut dépasser la cible souple. Si la limite totale connue est dépassée, la fenêtre échoue avant son premier appel. Tous les morceaux doivent réussir avant validation. Le plafond d’événements reste commun à la fenêtre logique. Des fenêtres trop grandes peuvent donc perdre des détails.
- Les deux tarifs manuels sont en **USD par million de tokens** et ne sont utilisés que pour cet aperçu. Pour OpenRouter, les tarifs du catalogue sont utilisés si le modèle correspond exactement. Un tarif absent reste inconnu. Le calcul additionne le coût des entrées et celui de toutes les sorties au plafond, raisonnement compris. La reprise peut ignorer des fenêtres déjà traitées. Les embeddings, les remises, les réessais, les liens StoryArc et le formatage de transport restent hors calcul.

**Vectorize** lance la lecture, **Resume** reprend ce qui n’a pas encore été lu, **Stop** arrête en gardant ce qui est fait. Avant une relecture, une confirmation (ouverte sur *Cancel*) indique les messages lus, le nombre de fenêtres (une ou plusieurs requêtes EventBase chacune selon le découpage), les événements actuels et les modèles, avec un prix quand il est connu (modèle OpenRouter choisi à la main).

La vectorisation est conçue pour aller au bout : requêtes doublées si elles se bloquent, embedding fractionné, pipeline extraction/insertion, et un cache d’empreintes qui permet de reprendre une lecture interrompue là où elle s’est arrêtée.

---

## Database Browser

Ouvert par **Action → Open browser** ou `/vf-browser`. **But :** voir et gérer tout ce qui est stocké.

**Liste des collections :**

- **Filtres** : par type, par verrou (*Active here*, *Active here only*, *A chat*, *A character*), en pause ou non, par nom ou ID.
- Sur chaque ligne : **pause** (une collection en pause sort des recherches), **Edit collection settings** (nom, **Active for this chat**, gestion des verrous chat et personnage, **Embedding model** utilisé pour la recherche), **Rename**, **Export as JSON**, **Export as PNG card**, **Compact collection** (Qdrant, collections EventBase et archives : retire les événements en double, sans appel LLM et sans retour arrière ; exportez avant), **Delete**.
- **Import a collection** : réimporte un export JSON ou PNG. Un import **conserve les listes StoryArc** qu’un fichier ne contient pas (un fichier 4.0.0 les remplace, listes vides comprises ; un fichier 3.6.x les laisse intactes), et sa confirmation nomme tout ce qu’il remplace : les chunks et leurs liens StoryArc, les fusions (y compris les fusions refusées, `storyEntityDismissedMerges`) et les noms masqués, l’enregistrement d’Entity-Lore, le nom affiché, les verrous chat et personnage (déverrouillés), l’auto-sync (coupée) et la pause (levée) — et ce qu’il **conserve** parce que le fichier ne le porte pas. Après l’import, les collections sont relues, donc la ligne remplacée compte de nouveau ses chunks. La lecture d’un gros fichier montre sa progression dans le panneau (avec **Stop** pour l’annuler) et le parsing se fait hors du thread principal quand un worker est disponible.
  - **Un import qui remplace une collection en garde une copie.** Avant d’effacer, il copie ses chunks. Si l’écriture échoue ou si vous l’arrêtez, la partie importée est effacée et les chunks d’origine sont remis, avec le pointeur d’auto-sync (trois essais). Si cette remise échoue aussi, le message d’erreur l’indique : la collection peut être vide ou garder une partie de l’import. Sur Standard, quand TauriTavern garde lui-même les vecteurs (Ollama, Transformers…), la remise doit recalculer les embeddings : l’import essaie donc d’abord un chunk, et s’arrête sans rien effacer si le serveur d’embedding ne répond pas. Si la copie ne peut pas être lue, l’import s’arrête avant de toucher à la collection. Une collection de **50 000 chunks ou plus** n’est pas remplacée : sa copie serait incomplète.
  - **Export tronqué.** Un export s’arrête à 50 000 chunks. Quand il atteint cette limite, le toast d’export le dit, le fichier le porte (`truncated`), et la confirmation d’import d’un tel fichier prévient qu’il peut ne contenir qu’une partie de la collection. Un export dont le fichier dépasserait la limite d’import de 400 Mio est refusé avant tout téléchargement, JSON comme PNG.
- **Resync registry** : reconstruit le registre des collections depuis le backend.
- Liens StoryArc : **Export links**, **Import links**, **Delete links**. La couverture des liens se lit **par page de 50 événements** (paginateur) : la ligne compte les événements de la page qui ont au moins un lien, même quand la cible est sur une autre page.

**Chunk Visualizer** (*Chunks* sur une collection) : tous les événements, avec recherche, filtre, tri et chargement limité (*Load at most*). Ouvrir un événement permet de modifier son texte (il est ré-embarqué à l’enregistrement) et son nom, de le **supprimer**, et de l’**épingler** (**Pin** / **Unpin**, voir [Core Facts](#core-facts)) ; les champs structurés (type, importance, personnages, objets, concepts, fils) sont affichés en lecture seule — ils se corrigent par le texte ou l’API publique. Le formulaire montre l’**Event ID** (stable à travers les éditions) à côté du **Point hash** (l’emplacement du vecteur), et un bouton **Source** ouvre les messages du chat dont l’événement a été lu : statut **Verified**, **Changed since it was read**, **Moved**, **Missing**, **Positions only (not verified)** ou **No source**, jamais un message inventé ; la source n’est lue que dans le chat ouvert. Les liens StoryArc écrits entre-temps sont conservés. Supprimer un événement retire aussi les épingles et les liens StoryArc/`updates` qui pointaient vers lui. Si la purge automatique de la fin du chat a été refusée, le visualiseur affiche en tête de collection un avertissement avec le nombre d’événements conservés et marque leurs lignes de la pastille **Kept after deleted end** (clé `event_id`, sinon hash du point ; au plus 50 clés listées, `eventCount` donnant le total). Supprimer une ou plusieurs de ces lignes retire leurs clés de l’état de refus ; quand il n’en reste plus, l’avertissement disparaît et le prochain contrôle d’auto-sync peut relire la collection.

**Recherche** : lance une requête sur plusieurs collections avec un filtre de mots-clés, un score minimum et un nombre de résultats par collection.

**Collections by size** : classe les collections par leur plus grosse entrée, pour repérer celles qui gonflent le prompt (*Refresh scan*).

**LoreBase** : pour chaque livre, ses clés et ses vecteurs avec **Export**, **Import** et **Delete**. **View chunks** ouvre les vecteurs ; **Edit entry** modifie l’entrée de lorebook d’origine puis réécrit ses vecteurs. Exportez vos clés une fois (chacune coûte un appel au modèle LoreBase) : **Import** les remet sans appel LLM. **LoreBase leftovers** liste les clés et vecteurs inutilisables ici (autre modèle d’embedding, livre disparu), à exporter ou supprimer.

Deux icônes d’œil sur les lignes **LoreBase** :

- l’œil de la ligne **keys** ouvre **Choose entries** sur ce livre, par-dessus le browser, sur la sélection que ce chat utilise (ou la première du livre). Chaque entrée y a son crayon pour lire et modifier ses clés et sa description ; à la fermeture, le browser relit ses lignes LoreBase ;
- l’œil de la ligne du **lorebook** exporte le livre entier en un seul fichier (lorebook, clés, descriptions, vecteurs, sélections), que **Import a collection** relit ensuite.

Un reste dont TauriTavern n’a plus le lorebook n’a pas d’œil : ses clés n’ont plus de livre où aller.

⚠️ **Supprimez toujours les collections depuis le Database Browser**, jamais à la main dans Qdrant ou dans les réglages : sinon le registre et les métadonnées restent orphelins.

---

## Menu baguette et Reply Lore

Le menu baguette de TauriTavern (à côté de la zone de saisie) contient une ligne **VectFox** qui se déplie en :

- **Menu** : ouvre le panneau VectTauri ;
- **Last reply’s lore** : les entrées de lorebook présentes dans le prompt de la dernière réponse (Reply Lore), pour vérifier ce que l’IA avait sous les yeux.
- **Where were we?** (« Où en étions-nous ? ») : à la reprise d’une partie, les 10 derniers événements mémorisés de la branche, les fils encore en suspens (12 au plus) et la note Story State si elle est activée. Aucun appel modèle, rien n’est écrit. Chaque ligne d’événement ouvre sa **Source** (voir [Database Browser](#database-browser)).

Sous la dernière réponse, une ligne **N memories used** (« N souvenirs utilisés ») compte les événements injectés dans cette réponse (une recherche de test ne la change pas) ; un clic ouvre **Last retrieval** sur sa recherche. Elle ne vit qu’à l’écran : un rechargement, un changement de chat ou un swipe la retire. Elle n’apparaît pas si la trace de Last retrieval est désactivée, ni sous une image ou un message média : seul un message texte reçoit le reçu.

---

## Slash commands

Six commandes permettent à une Quick Reply ou à un script de faire ce que font les boutons. `/help slash` les liste avec leurs arguments. Doc complète : [Doc/features/slash-commands.md](Doc/features/slash-commands.md).

| Commande | But |
|---|---|
| `/vf-search [return=…] [texte]` | Renvoie le texte qu’EventBase injecterait pour ce texte (même recherche qu’une réponse : collection en usage, re-rank, StoryArc et Agent Mode selon vos réglages). Rien n’est injecté ; le résultat part dans le *pipe*. Sans texte : cherche avec les derniers messages, autant que **Query depth**. **Demande confirmation à chaque fois**, même lancée par un script, car elle coûte des appels au modèle ; **Cancel** ne fait aucun appel et renvoie un texte vide. |
| `/vf-status [return=…]` | État du chat (comme la page AutoSync, refus de purge compris). Seul : toast ; `return=object` : JSON (`isVectFoxOn`, `state`, `collectionName`, `isAutoSyncOn`, `messageCount`, `readMessageCount`, `unreadMessageCount`, `failedWindowCount`, et `deletedTailRefusal` = `null` ou `{reason, eventCount, note}`). Quand un refus de purge a conservé des événements, la ligne ajoute `Warning: …` avec le nombre, la raison et le rappel de les revoir ou supprimer dans le Database Browser. |
| `/vf-enable [return=…] [on\|off\|toggle]` | Allume ou éteint VectTauri (interrupteur général). Sans argument : indique l’état. Demande confirmation quand l’état changerait ; **Cancel** ne change rien. |
| `/vf-sync` | Lit ce qu’EventBase n’a pas encore lu, après confirmation. Répond `read`, `up-to-date`, `cancelled`, `stopped`, `failed`, `busy`, `no-chat`, `no-collection`, `new-collection` ou `no-model`. |
| `/vf-vectorize start=<ID> end=<ID> [again=true]` | Lit une plage de messages par leurs ID. `again=true` relit et remplace. Chaque borne s’étend à la fenêtre entière qui la contient. |
| `/vf-browser` | Ouvre le Database Browser. |

**Recette — les souvenirs dans votre Author’s Note :**

1. **Core → Retrieval → Search memory on each reply** : **off** (sinon l’IA reçoit les souvenirs deux fois).
2. Créez une Quick Reply avec ce script, et cochez **Execute on user message** (et **Invisible** si vous ne voulez pas de bouton) :

   ```text
   /vf-search {{lastUserMessage}} | /setvar key=memories
   ```

3. Dans l’Author’s Note, placez la macro où vous voulez :

   ```text
   [Ce qui s’est passé, d’après la mémoire de l’histoire :]
   {{getvar::memories}}
   ```

La Quick Reply s’exécute avant la construction du prompt : les souvenirs correspondent toujours au message que vous venez d’envoyer. Un *swipe* ou un *regenerate* garde les souvenirs du dernier message, qui est bien celui auquel l’IA répond.

**Attention :** comme `/vf-search` demande confirmation, cette Quick Reply ouvre une question à chaque message envoyé. **Cancel** laisse ce message sans souvenirs (la variable est vidée).

**Recette — synchroniser tous les 20 messages** (Quick Reply en *Execute on AI message*) :

```text
/vf-status return=object | /setvar key=vf |
/getvar key=vf index=unreadMessageCount | /setvar key=vfUnread |
/if left=vfUnread right=null rule=neq {:
    /if left=vfUnread rule=gte right=20 {: /vf-sync :}
:}
```

**Pièges :** `return=` se place **avant** le texte. Tapée seule dans la zone de saisie, la valeur renvoyée par une commande est perdue : redirigez-la (`/vf-search Mira | /popup`). `/vf-sync` et `/vf-vectorize` fonctionnent même quand VectTauri est éteint.

---

## Ajouts propres à VectTauri

### Transport intégré

Aucun plugin Node Similharity, Node.js, Termux ou serveur supplémentaire n’est nécessaire. Les URLs `/api/plugins/similharity/*` sont servies dans le WebView :

- Standard/Vectra utilise `/api/vector/*` du moteur Rust de TauriTavern ;
- Qdrant utilise le REST direct ;
- toutes les autres requêtes passent par le `fetch` d’origine de l’hôte.

Le shim intégré implémente le contrat HTTP `/api/plugins/similharity/*` de **Similharity 4.0.0** (`BUILTIN_PLUGIN_VERSION`) et reprend les comportements des versions **4.0.2 à 4.0.6** (annulation des requêtes, pannes Qdrant, décisions Jev) ; les tests de parité couvrent les écarts 1 à 10 et les routes de chunks, listes et statistiques :

- **ordre des écritures par collection** (`builtin-write-order.js`) : les insertions s’enregistrent dès leur arrivée ; suppressions, modifications et purges marquent les insertions en cours comme dépassées, pour qu’une tentative lente ou doublée (*hedge*) ne fasse pas réapparaître un élément supprimé ;
- **sécurité des requêtes** (`builtin-safety.js`) : en-têtes vérifiés avant envoi, messages d’erreur serveur explicites, clés masquées dans tout texte d’erreur ;
- **embeddings depuis le WebView** (`builtin-embedding.js`) : OpenRouter, Custom/OpenAI-compatible (ex. NanoGPT) et vLLM, appelés directement, y compris sur un profil de connexion ;
- **décisions Jev** (`builtin-decisions.js`) : la route `/systemone` de LoreBase **Fast and Cheap [Jev]**, sur un profil OpenRouter ou Custom ;
- **clés et descriptions LoreBase** (`builtin-qdrant.js`) : l’enregistrement d’une entrée porte son titre, ses clés **et sa description**, comme Similharity 3.4.22 ; la relecture les rend tous les trois. Une description qui n’est pas une chaîne, ou qui dépasse 2 000 caractères, est refusée avant que Qdrant ne soit appelé.

### Clés API dans le WebView

TauriTavern ne renvoie au WebView que des clés masquées, et refuse `/api/secrets/find` (erreur *« Keys exposure not allowed »*) tant que l’exposition des clés n’est pas autorisée. Or le shim intégré appelle lui-même les APIs d’embedding et Jev : il lui faut la clé en clair.

VectTauri garde donc sa propre copie des clés collées dans ses boîtes de clé, dans le store d’extension de TauriTavern (jamais dans les réglages). Ordre de recherche d’une clé (`builtin-credentials.js`) :

1. la copie locale de VectTauri ;
2. sinon `/api/secrets/find` sur l’hôte. Avec l’identifiant de clé d’un profil, l’hôte passe en premier, puisqu’un profil peut viser une autre clé que la copie locale.

Si l’hôte refuse une fois (403), VectTauri ne le redemande plus pendant la session : le toast « Backend error » n’apparaît qu’une fois, et un avertissement dans les logs indique quoi faire.

Les appels de chat (EventBase, Agent Mode, StoryArc, modèle LoreBase) ne sont pas concernés : ils passent par le Connection Manager, et c’est le backend de TauriTavern qui lit la clé du profil.

### Clé API Jev

**WorldInfo → LoreBase model → Accuracy « Fast and Cheap [Jev] » → Jev → Jev API key**, affiché sous TauriTavern uniquement.

- La clé est gardée seulement par VectTauri (pas dans les secrets de TauriTavern, pas dans les réglages) et envoyée seulement à Jev.
- Jev l’utilise en priorité, sans interroger l’hôte : plus de toast *« Keys exposure not allowed »* au Test connection.
- La poubelle la supprime, après confirmation.
- Sans clé ici, Jev essaie la copie locale du fournisseur, puis l’hôte. Sur un profil Custom sans clé, Jev est appelé sans en-tête `Authorization`.

### Reasoning effort

Un modèle de raisonnement n’est obligatoire pour aucun module. L’extraction EventBase et Story State demandent une sortie structurée. Les choix de fils et de passages StoryArc, la sélection LoreBase High Accuracy et la vérification des noms Entity-Lore peuvent demander un effort faible indépendamment du réglage général. La recherche vectorielle et la comparaison sémantique utilisent des embeddings.

**Estimate full read** affiche l’effort demandé et signale les paramètres absents du catalogue, les plafonds de sortie incompatibles et le risque d’épuiser un petit budget par le raisonnement. Un fournisseur peut ignorer la demande. Si le compteur de raisonnement consomme toute la sortie malgré `none`, vérifie le profil, essaie **Low** si le modèle le prend en charge, ou utilise un autre extracteur. Augmenter la fenêtre d’entrée ne relève pas la limite de sortie.

**Core → EventBase model → Reasoning effort** remplace l’ancien interrupteur *Turn off model thinking* :

- **None** (demande au fournisseur de désactiver le raisonnement), **Minimal**, **Low**, ou **Model default** (paramètre omis) ;
- si le fournisseur refuse `none` et `minimal`, essayer **Low** ou **Model default** ;
- tant que le menu n’a pas été changé, l’ancien réglage `should_disable_thinking` s’applique (`none` ou `minimal`) ;
- le choix s’applique aussi au modèle de liens StoryArc.

### Qdrant direct

Le backend Qdrant local est pris en charge de bout en bout par le transport intégré :

- collections séparées ou `vecttauri_main` (**One shared collection**) ;
- sparse vectors `text_sparse`, RRF et formula rerank Qdrant ≥ 1.13 ;
- métadonnées, hashes épinglés et sentinelle du tokenizer ;
- clés et livres LoreBase ;
- numéros de changement et journal des suppressions (lecture incrémentale de l’API publique).

### Story State

**But :** une note courte sur la **situation actuelle** (où et quand, qui est présent, objectifs, fils ouverts), injectée à chaque réponse et mise à jour après les runs EventBase. Elle complète la mémoire des événements passés par un instantané du présent.

Carte **ChatHistory → Story State** :

| Réglage | Usage |
|---|---|
| **Use Story State** | Construit et injecte la note (défaut : off). Off : la note stockée reste intacte, et le bloc est retiré du prompt. |
| **Lock the note** | Bloque les mises à jour automatiques en gardant le texte actuel. |
| **Update every N windows** | Fenêtres d’extraction entre deux mises à jour automatiques (défaut 3, de 1 à 20). |
| **Max note characters** | Longueur maximale (défaut 2 000, de 300 à 8 000) ; une note écrite par le modèle est coupée en fin de ligne, jamais au milieu d’une phrase. **Save** refuse une note plus longue que vous avez tapée et laisse votre texte dans la boîte. |
| **Max update tokens** | Plafond d’un appel de mise à jour (défaut 1 000, de 100 à 4 000). |
| **Note** | La note de ce chat, modifiable à la main. |
| **Save note** | Enregistre la note modifiée ; la prochaine mise à jour part d’elle. |
| **Undo last change** | Revient à la version d’avant la dernière mise à jour ou le dernier enregistrement. |
| **Update now** | Met à jour tout de suite. |
| **Rebuild from whole chat** | Reconstruit la note depuis tout le chat. Une lecture manuelle complète peut aussi créer la note si elle est absente, active et déverrouillée. |
| **Clear note** | Efface la note, sa version précédente et la dernière note écartée. |

Couper **Use Story State** ou le master switch retire le bloc `<VectTauriStoryState>` du prompt dès le tour suivant.

#### Retour à un ancien point du récit

Si tu supprimes la fin du chat, VectTauri vérifie la note **Story State** sans attendre AutoSync. Les nouvelles notes et leurs brouillons gardent une empreinte des messages qui les ont alimentés. Un changement du texte à longueur égale, par exemple un swipe, est aussi vérifié avant l’injection. Les anciennes notes sans empreinte ne disposent que de leur position de lecture si elle est connue.

- Si la note correspond encore aux messages conservés, elle reste utilisable.
- Si elle décrit la suite supprimée, VectTauri restaure la version précédente uniquement si son empreinte correspond. Sinon, le bloc reste vide. La dernière note écartée reste consultable dans **ChatHistory → Story State → Note excluded after a story change**. Le verrou protège contre les réécritures automatiques, mais une note incompatible reste exclue du prompt.
- La suppression ne commande aucun appel Story State. La prochaine mise à jour programmée reprend depuis la version valide ou repart du début. Pour régénérer immédiatement la note, déverrouille-la et utilise **Rebuild from whole chat**. Une longue histoire peut nécessiter plusieurs appels facturés.

Ce contrôle ne purge pas les vecteurs à lui seul. **Suppression en fin de chat :** dès que tu supprimes la fin du chat (VectTauri activé et collection en usage), VectTauri lance le nettoyage des événements des messages supprimés, avec ou sans **Auto-sync this chat**. Le retrait des épingles et des liens StoryArc suit. Le nettoyage s’appuie sur une copie du chat au moment de la suppression : même si tu renvoies aussitôt des messages, il juge la coupure sur cette copie. Avant chaque réponse, VectTauri vérifie aussi la coupure avant de lancer la recherche (dans la limite du **Retrieval timeout**), pour qu’une réponse juste après un renvoi ne retrouve pas les souvenirs supprimés.

**Suppression au milieu du chat ou résumé :** ces cas ne sont pas nettoyés automatiquement. VectTauri refuse de supprimer des événements quand les messages conservés se sont déplacés (suppression au milieu) ou quand un résumé a remplacé des messages, pour ne pas effacer un souvenir encore valable. Le refus reste journalisé en Verbose (**Action → Console verbosity**), mais il est désormais visible : la page **AutoSync** affiche un avertissement avec le nombre d’événements conservés quand il le connaît — « Memories of messages deleted at the end of this chat were kept (3 events): the automatic purge was refused because the kept story moved or a summary replaced messages. Review or delete those events in the Database Browser so they are not recalled. » — et le **Chunk Visualizer** du **Database Browser** marque les lignes concernées **Kept after deleted end** (voir [Database Browser](#database-browser)). La notice en tête de collection s’ouvre sur « The automatic purge was refused: memories of messages deleted at the end of this chat were kept (3 events). » et indique que les lignes marquées peuvent être revues ou supprimées ; au-delà de 50 clés, elle renvoie au prochain contrôle d’auto-sync qui reliste les événements encore conservés. `/vf-status` ajoute le même refus (`deletedTailRefusal`, `eventCount`, `note`) et un `Warning:` à sa ligne. L’état `getDeletedTailRefusal` porte `{ reason, tip, chatLength, eventKeys, eventCount }` : `eventKeys` liste au plus 50 clés (`event_id`, sinon hash du point) et `eventCount` compte tous les événements conservés ; il est effacé par une vérification ultérieure qui n’est plus refusée, un reset, une suppression/import, ou quand le chat n’est plus plus court que le tip. Supprimer les événements désignés dans le Chunk Visualizer retire leurs clés (`removeDeletedTailRefusalKeys`) ; quand il n’en reste plus, l’avertissement disparaît et le refus mémorisé est oublié pour que le prochain contrôle d’auto-sync relise la collection. Le refus et ses clés sont conservés dans la progression de la collection (ils survivent au rechargement ; l’export les omet) ; les événements sans clé utilisable ne sont pas marqués. En cas de doute, vérifie la collection avant de continuer.

### Core Facts

**But :** des événements essentiels (un serment, une identité secrète, une règle du monde) **toujours injectés**, dans un bloc séparé, sans passer par le Top-K.

- Curseur **ChatHistory → EventBase retrieval → Core facts to inject** : nombre d’événements épinglés injectés ; `0` désactive le bloc.
- Dans **Database Browser → Chunk Visualizer**, ouvrez un événement puis **Pin** ou **Unpin**.
- Les épingles sont stockées dans `pinnedEventHashes`, dans les métadonnées de collection.
- Un événement marqué persistant (`should_persist`) et d’importance 8 ou plus est **épinglé automatiquement** à son écriture.
- Un événement déjà dans le bloc Core Facts n’est pas injecté une seconde fois dans le bloc mémoire.
- Toute modification, suppression ou import d’événements rafraîchit le bloc au tour suivant.
- Les événements épinglés sont lus par leurs identifiants, sans parcourir la collection, et la lecture est bornée par **Retrieval timeout** : un Qdrant qui ne répond pas ne bloque plus la réponse.

### Last retrieval

**But :** comprendre pourquoi l’IA s’est souvenue (ou pas) de quelque chose. Le bouton **Last retrieval** de ChatHistory affiche :

- la requête utilisée ;
- le backend et le mode de re-rank ;
- le résultat **final** de la dernière recherche : nombre d’événements réellement injectés, **octets UTF-8 du bloc complet** (phrase de cadrage, contexte RAG, balise XML, événements), et si le budget partagé a finalisé le bloc (`shared budget finalized`) ou non (`shared budget not used`), avec le nombre d’événements écartés par le formatage ou le budget (`N dropped by budget`) et leurs clés (`Dropped by budget: …`) ;
- les événements écartés et la raison du rejet : les statuts existants (sous le top-K, sous l’importance minimale, doublon, déjà dans le contexte, déjà en Core Facts, siège cédé à un rappel ou à la variété) sont conservés, et deux nouveaux statuts couvrent la suite : **Trimmed by formatting or budget** (`trimmed_by_budget`) pour un événement retenu par la recherche puis retiré au formatage ou par le budget — y compris les lignes StoryArc coupées par le budget —, et **Replaced by StoryArc** (`replaced_by_story_arc`) pour un événement de pré-recherche remplacé par le bloc StoryArc lorsque celui-ci n’a pas été coupé par le budget ;
- pour chaque événement, les composantes du score : similarité, importance, persistance, fraîcheur, bonus d’ancre, bonus de duo, décote liée à l’âge et formule appliquée selon le mode de classement.

La trace est d’abord **provisoire** (elle montre le top-K de la recherche, avant formatage/budget : `before formatting/budget`), puis **finalisée** dès que le bloc que la réponse ou l’aperçu (dry-run, Query Tester, Recall Lab) injecte réellement est connu. Elle est rangée sous l’identifiant du chat (son UUID), et relue sous le même ; une finalisation tardive n’écrase ni un chat changé ni une trace remplacée par une recherche plus récente.

**Limites.** La trace reste provisoire tant que `finalize()` n’a pas tourné (par exemple un prompt remplacé ou un chat changé pendant la préparation du budget partagé). En Agent Mode ou StoryArc, les événements ajoutés après la pré-recherche n’ont pas de ligne de candidat, mais le compte, les octets et les clés finales sont exacts ; StoryArc marque les lignes de pré-recherche qu’il remplace, ou les marque `trimmed_by_budget` quand le budget coupe des lignes StoryArc. L’inspecteur est actif tant que `eventbase_inspector_enabled` n’est pas `false`.

---

## Règles d’activation des collections

Une collection n’est interrogée que si tous ces contrôles passent :

1. **Pas en pause** (bouton pause dans le Database Browser) ;
2. **Active for this chat** : verrouillée sur ce chat (ou sur son personnage).

Vectoriser un chat verrouille sa collection sur lui. Une collection créée depuis un fichier `.jsonl` n’est verrouillée sur aucun chat : activez-la dans chaque chat qui doit la lire. Si plusieurs collections sont verrouillées, **AutoSync → Collection in use here** choisit celle qu’EventBase lit et écrit.

---

## Anciennes collections

Les collections actives sont :

- `vf_eventbase_...` : mémoire de chat ;
- `vf_archiveevent_...` : archives importées depuis un fichier ;
- `vf_lorebase_...` : vecteurs LoreBase.

Au démarrage, une fois les collections découvertes et TauriTavern chargé, VectTauri **supprime les collections des anciennes versions qu’il ne lit plus**, et affiche une fenêtre qui les nomme. Si une suppression échoue, elle est retentée au démarrage suivant.

- `vf_lorebook_...` (anciens lorebooks vectorisés par Semantic World Info) : supprimés, car LoreBase écrit ses propres clés et vecteurs pour les entrées choisies. Leurs verrous de chat et de personnage sont déplacés vers la première sélection LoreBase du livre, et le livre continue de fonctionner comme un lorebook TauriTavern ordinaire avec ses clés. La fenêtre indique quels livres sont concernés et comment les confier à LoreBase.
- `vf_character_...`, `vf_document_...` et les collections des types `character`, `document`, `url`, `wiki`, `youtube`, `file` (ancienne vectorisation ChunkBase) : supprimées, car Vectorize Content ne lit plus que les chats. La mémoire des chats n’est pas touchée ; l’import d’un export de ces collections de sources retirées est refusé.

Avant de mettre à jour depuis une version antérieure, exporte ce que tu veux conserver : les collections supprimées ne sont pas recréées automatiquement. Pour un ancien lorebook, garde une copie du livre TauriTavern lui-même (ses clés suffisent à le refaire fonctionner comme lorebook ordinaire).

---

## Limites actuelles

- **Suppressions en milieu de chat et résumés** : seuls les événements des messages supprimés en fin de chat sont nettoyés automatiquement (dès la suppression, avec ou sans auto-sync). Une suppression au milieu du chat ou un résumé qui remplace des messages n’effacent pas les événements correspondants ; le refus est journalisé en Verbose, la page **AutoSync** affiche un avertissement avec le nombre d’événements conservés, `/vf-status` le reprend et le **Chunk Visualizer** marque les lignes **Kept after deleted end** ; supprimer ces lignes retire leurs clés, et l’état est effacé par une vérification non refusée, un reset, une suppression/import, ou quand le chat n’est plus plus court que le tip (voir [Retour à un ancien point du récit](#retour-à-un-ancien-point-du-récit)). Limites : au plus 50 clés listées (`eventCount` peut être plus grand ; le prochain contrôle relit la collection), événements sans `event_id` ni hash non marqués ; le refus et ses clés sont conservés dans la progression de la collection (survivent au rechargement).
- **Recall Lab** : mesure le bloc EventBase seul en dry-run (LoreBase, Summarizer, Core Facts, Story State et StoryArc sont hors mesure, le budget partagé n’est pas finalisé). Des **runs réels** existent depuis le 19–20/12/2026 (14 rapports, dont 13 sur la collection de 89 événements et 1 pilote sur 166 ; qwen3-embedding-8b), mais ils ne couvrent ni l’extraction ni la génération ; la baseline A n’est pas constante d’un run à l’autre. Ces 14 rapports ne contiennent pas le snapshot complet des réglages ; les **nouveaux rapports** l’incluent depuis le 20/12/2026. Voir [Recall Lab](Doc/features/recall-lab.md) et [le journal des runs](Doc/formation/recall-lab-runs-2026-12-20.md).
- **Causes des manqués (Recall Lab)** : lues dans la trace en mémoire du chat, plafonnée à 60 candidats ; une trace absente (recherche réutilisée, inspecteur coupé hors Lab, échec) donne `unknown`, et le mode exact ne distingue pas « jamais extrait » (il n’y a alors pas de `not-stored`). Voir [Recall Lab](Doc/features/recall-lab.md).
- **Source d’un souvenir** : lue dans le chat ouvert uniquement ; un souvenir d’un autre chat ou d’une archive ressort généralement **Changed** ou **Missing**, un événement ancien sans empreintes n’a que ses positions (**Positions only**), et une séquence déplacée qui correspond à plusieurs endroits est signalée ambiguë (le premier est montré). La source n’est pas encore proposée depuis Last retrieval ni le reçu, dont la trace ne porte pas les empreintes.
- **Outils agent TauriTavern** : disponibles à partir de TauriTavern 2.4.0 seulement ; ils servent un run de chat et refusent une session ou un autre chat. `search_memory` coûte un appel d’embedding (et le routeur StoryArc ou le planificateur Agent Mode s’ils sont actifs) ; `where_were_we` est gratuit. Aucun test sur un hôte TauriTavern réel ni sur un agent lancé n’a été fait : le contrat est vérifié dans la source et les docs de TauriTavern et couvert par un faux hôte. Voir [Outils mémoire pour l’agent](Doc/features/agent-tools.md).
- **Événements importés** : un événement stocké est traité comme une donnée non fiable à l’injection. Les délimiteurs de macros `{{…}}` de son texte sont espacés, les balises d’enveloppe (tag XML configuré, `VectFoxMemory`, `VectFoxSummarizer`, `memory`) sont échappées, et les fins de ligne des champs sont repliées pour qu’il ne puisse pas forger une ligne du bloc. Le **Context prompt** de la page RAG reste volontairement macro-actif ; les prompts internes des modèles (extraction, StoryArc, planner) et les textes réécrits par un modèle (Story State, fiches Entity-Lore) sont hors de ce durcissement.
- **Budgets mémoire** : le budget par scène/profil et le budget partagé coupent aussi StoryArc par lignes entières (tête + première ligne protégées) ; les minima protégés peuvent dépasser un cap ou le total et restent entiers (comptés et journalisés, pas un plafond dur absolu). La carte **Memory budget (bytes)** et `memoryBudget` sont un instantané avant compression du lore ; les octets EventBase incluent framing, RAG et XML alors que le cap porte sur le corps ; un bonus de forte correspondance peut dépasser le total ; LoreBase n’a pas de compteur d’écartés ; le budget adaptatif seul ne coupe pas StoryArc (voir [Gestionnaire de contexte](#gestionnaire-de-contexte)).
- **Compteurs d’embeddings** : la carte **Embedding calls & cache** est de session (non persistée), sans tarif ni coût USD (embeddings hors ledger), les tokens sont seulement ceux rapportés par le fournisseur ou le plugin (les autres appels restent `Calls without token report`, sans estimation), les appels côté hôte sont exclus, un `batch-embeddings` du plugin hors TauriTavern compte pour une requête, le dédoublonnage TauriTavern (shim WebView vs rapport du plugin) n’est pas validé sur hôte réel, et aucun texte, secret ni message d’erreur n’est stocké (voir [Embedding calls & cache](#embedding-calls--cache)).
- **Production tests** : l’option de **Diagnostics → Checks** écrit dans de vraies collections `vf_test_*` et consomme de vrais appels d’embedding ; à réserver aux diagnostics ciblés (voir [Page Action](#page-action)).
- **Qdrant Cloud** fonctionne avec la clé collée dans **Core → API key** (voir [Vector backend](#vector-backend)). Une clé enregistrée par une ancienne version dans les réglages est recopiée dans le store de VectTauri au démarrage ; une clé déjà déplacée dans les secrets de TauriTavern doit être recollée une fois. Si le cluster refuse l’origine du WebView et que l’hôte n’expose pas de `fetch` HTTP natif, l’appel échoue.
- **LoreBase Fast and Cheap [Jev]** fonctionne sur un profil OpenRouter ou Custom. Sous TauriTavern, collez la clé dans **Jev API key** : la clé du profil reste cachée par l’hôte.
- **Embeddings OpenRouter / OpenAI-compatible (Custom, vLLM, ex. NanoGPT) avec Qdrant** fonctionnent après avoir collé la clé une fois dans la boîte correspondante (**Core → Embedding**, boîte OpenRouter ou vLLM). Il n’existe pas de boîte de clé « Custom » : la boîte vLLM écrit à la fois les emplacements `api_key_custom` et `api_key_vllm` de l’hôte. Seul `transformers` (et une clé OpenRouter absente) répond encore `501` sur `/get-embedding` et `/batch-embeddings` : avec **Qdrant** et pour **Test connection**. Sur **Standard**, la recherche avec `transformers` fonctionne : TauriTavern calcule l’embedding et le score lui-même (`/api/vector/query`), et le boost BM25 s’applique.
- Les clés enregistrées avant la prise en charge des copies locales doivent être recollées une fois dans VectTauri (l’hôte ne renvoie que leur version masquée).
- **Agent Mode, StoryArc, LoreBase et Entity-Lore** nécessitent Qdrant.
- Les **écritures de l’API publique** (modifier ou supprimer un événement) ne sont disponibles que sur Qdrant (`backend-unsupported` ailleurs).
- Les modes **OpenRouter** et **vLLM** manuels des listes de fournisseurs sont en voie de retrait au profit des profils de connexion.
- Aucun module Rust n’est fourni dans cette extension.
- Sur **Standard**, Summarizer Injection lit encore la collection clé par clé par l’hôte : sur une très grosse collection, la première réponse d’une session est plus lente qu’avec Qdrant.
- **Usage personnel** : Qdrant n’a pas de contrôle d’accès par utilisateur dans son installation par défaut. N’exposez pas votre Qdrant sur Internet ni à d’autres utilisateurs.

---

## FAQ et dépannage

**Que recherche VectTauri ?**
L’historique du chat, via EventBase : le chat en cours et les fichiers `.jsonl` importés, stockés sous forme d’événements. Les lorebooks seulement via LoreBase, et seulement les entrées que vous avez activées.

**« No embeddings available »**
**Core → Embedding → Test connection**, puis **Action → Diagnostics**, qui vérifie le backend et l’appel d’embedding. Sous TauriTavern, vérifiez que la clé a bien été collée dans la boîte de VectTauri (voir [Clés API dans le WebView](#clés-api-dans-le-webview)).

**Aucun événement n’est retrouvé**
Ouvrez d’abord un chat (pas l’accueil). Dans le Database Browser, la ligne de la collection doit indiquer « Locked to this chat » ; sinon, **Edit collection settings → Active for this chat**. Vérifiez aussi que **Search memory on each reply** est actif, et consultez **Last retrieval**.

**Qu’est-ce que l’IA retrouverait pour ce message ?**
**Action → Query Tester** : tapez le message, sans rien envoyer au chat. Pour la dernière vraie réponse : **ChatHistory → Last retrieval**.

**EventBase a consommé 2 048 tokens sans réponse, malgré Reasoning effort sur None**

Vérifie le profil d’extraction et la limite de sortie que le fournisseur accepte. Dans **ChatHistory → Advanced**, essaie **Max output tokens** à `4096`, puis `8192` si nécessaire et compatible. Teste sur une fenêtre et vérifie le coût. Si le modèle consomme encore toute la sortie en raisonnement, essaie un extracteur qui répond directement. Une fenêtre d’entrée de 1M ne résout pas une sortie coupée.

**Une fenêtre EventBase expire mais d’autres événements ont été extraits**

Vérifie d’abord **Backend health → Check coverage**. Si les appels prennent environ 99 secondes, teste un délai de `120000` ms et un plafond adaptatif de `300000` ms. Reprends les fenêtres concernées avec **Retry failed windows**. Le [fractionnement](#reprendre-une-extraction-interrompue) peut ajouter des appels payants.

**Le plafond local bloque les appels**

Dans **ChatHistory → Model routing and spending**, utilise **Check limits and usage**. Vérifie la réserve par appel, le solde journalier et mensuel en UTC et la disponibilité de Web Locks. **Reset counters** dans les diagnostics efface les statistiques de session. Les réserves locales restent comptabilisées.

**Timeouts ou erreurs `500` sur les lots d’embeddings**
Dans **Core → Embedding** (vue **Advanced**), baisse **Insert batch size** (par exemple à 10) et relance : des requêtes plus petites reviennent plus vite et un texte en échec entraîne moins d’autres textes avec lui. Laissez **Hedge slow calls** actif.

**La vectorisation d’un long chat est lente**
Consulte **Model usage** pour identifier les appels lents. Si le fournisseur accepte davantage de requêtes simultanées et que les appels réussissent, augmente progressivement **Windows at once**. En cas de limitation de débit, réduis la concurrence et respecte les quotas du fournisseur.

**« Unsupported value: 'temperature' » ou « Bad Request » à chaque appel**
Coupez **Send temperature**, activez **Use max_completion_tokens** si le modèle le demande, et essayez un autre **Reasoning effort** (Low ou Model default).

**Puis-je changer le tokenizer CJK ou le modèle d’embedding en cours de route ?**
Non. Choisissez-les avant la première vectorisation. Un changement impose de revectoriser la collection. Depuis le 12/12/2026, une recherche ignore les vecteurs faits par un autre modèle d’embedding que celui avec lequel elle cherche, même de même taille, au lieu de les noter avec des scores absurdes. Le modèle compte avec son fournisseur : le même modèle passé d’OpenRouter à un profil Custom compte comme un autre modèle. Après un tel changement, la mémoire trouve donc moins d’événements (aucun si toute la collection vient de l’ancien modèle) tant que la collection n’est pas revectorisée. Les vecteurs qui ne disent pas quel modèle les a faits (collections plus anciennes) sont encore utilisés.

**Comment configurer NanoGPT ?**
Deux profils Custom dans TauriTavern : embedding sur `https://nano-gpt.com/api/v1/embeddings` (chemin complet) avec `Qwen/Qwen3-Embedding-8B`, modèle EventBase sur `https://nano-gpt.com/api/v1`. Activez « Enable paid models on API » dans votre compte NanoGPT. Collez la clé une fois dans la boîte vLLM de VectTauri pour les embeddings. Si le profil DeepSeek refuse **None**, teste **Model default** ou **Low** selon les paramètres acceptés.

**Comment supprimer une collection proprement ?**
Toujours depuis le **Database Browser** (corbeille sur la ligne). Jamais à la main dans Qdrant ou dans les réglages.

**Les réglages « scene » de VectHare ont disparu ?**
Oui, ils appartenaient à l’ancien découpage en chunks ; le chat passe maintenant par EventBase.

---

## Pour les développeurs

### API publique

`globalThis.VectFox` expose, pour les autres extensions :

- des **événements** versionnés (`vectfox_ready`, `vectfox_eventbase_synced`, `vectfox_eventbase_events_deleted`, `vectfox_eventbase_collection_changed`, `vectfox_llm_call_finished`, `vectfox_lorebase_book_changed`, `vectfox_entitylore_changed`) ;
- le chat et sa collection, toutes les collections du chat, un instantané des réglages ;
- la **lecture incrémentale** d’EventBase par numéros de changement, avec journal des suppressions ;
- `eventBase.search()`, une recherche identique à celle d’une réponse ;
- la **modification et suppression** d’événements, la **lecture et modification** de LoreBase (livres, entrées, sélections, épingles, verrous, clés) et d’Entity-Lore ;
- la déclaration d’une *message source* (un résumeur qui indique quels messages ses résumés représentent, pour que le ghosting ne les retire pas).

Chaque écriture d’une autre extension attend l’accord de l’utilisateur : une question par extension et par groupe d’écritures, valable jusqu’au rechargement (**Suppress all warnings** les saute). Référence complète : [Doc/developers/public-api.md](Doc/developers/public-api.md).

### Outils mémoire pour l’agent TauriTavern

Sous **TauriTavern 2.4.0 ou plus**, VectTauri enregistre deux outils en lecture seule auprès de l’agent natif (`window.__TAURITAVERN__.api.agent.tools.register`) : `extension/vecttauri:search_memory` (la recherche réelle d’une réponse, sans injection ni écriture) et `extension/vecttauri:where_were_we` (le même récapitulatif que « Where were we ? », sans aucun appel modèle ni embedding). Ils ne lisent que le chat ouvert, refusent un autre chat ou une session, et n’écrivent jamais. Il faut les autoriser dans le profil de l’agent (`tools.allow`). Détail, schémas d’arguments et limites : [Doc/features/agent-tools.md](Doc/features/agent-tools.md).

### Documentation

| Fichier | Contenu |
|---|---|
| [Doc/getting-started/install.md](Doc/getting-started/install.md) | Installation. |
| [Doc/getting-started/first-setup.md](Doc/getting-started/first-setup.md) | Première configuration, pas à pas. |
| [Doc/getting-started/faq.md](Doc/getting-started/faq.md) | FAQ et dépannage. |
| [Doc/features/eventbase.md](Doc/features/eventbase.md) | EventBase : extraction et événements. |
| [Doc/features/search.md](Doc/features/search.md) | La recherche. |
| [Doc/features/vectorizing.md](Doc/features/vectorizing.md) | Vectoriser un chat. |
| [Doc/features/recent-memory.md](Doc/features/recent-memory.md) | Mémoire récente et ghosting. |
| [Doc/features/multi-language.md](Doc/features/multi-language.md) | Prise en charge des langues. |
| [Doc/features/slash-commands.md](Doc/features/slash-commands.md) | Toutes les slash commands, avec exemples. |
| [Doc/features/lorebase.md](Doc/features/lorebase.md) | LoreBase : fonctionnement, coûts, écran de sélection, clés et descriptions. |
| [Doc/features/entity-lore.md](Doc/features/entity-lore.md) | Entity-Lore : contenu, déclenchement, appels LLM. |
| [Doc/features/living-lore.md](Doc/features/living-lore.md) | Living lorebook : entrées tenues à jour par chat, réglages, coûts. |
| [Doc/features/story-arc.md](Doc/features/story-arc.md) | StoryArc : onglets, liens, entités, blocs. |
| [Doc/features/recall-lab.md](Doc/features/recall-lab.md) | Recall Lab : où, ce qui est mesuré, schéma JSON v1, métriques, A/B, fixture et limites. |
| [Doc/features/agent-tools.md](Doc/features/agent-tools.md) | Outils mémoire pour l’agent natif de TauriTavern : `search_memory`, `where_were_we`, ciblage du chat, activation dans un profil, limites. |
| [Doc/features/action-page-tools.md](Doc/features/action-page-tools.md) | Les outils de la page Action : Database Browser (notice et pastilles « Kept after deleted end »), Text Cleaning, Query Tester, Recall Lab, Embedding calls & cache (Backend health, tokens rapportés), Memory budget (Context), aperçu du résumé. |
| [Doc/getting-started/types-of-memory.md](Doc/getting-started/types-of-memory.md) | Les quatre mémoires de TauriTavern, et ce que VectTauri y ajoute. |
| [Doc/getting-started/writing-lorebook-entries.md](Doc/getting-started/writing-lorebook-entries.md) | Écrire des entrées de lorebook que LoreBase et Entity-Lore pourront utiliser. |
| [Doc/HISTORIQUE-ET-ROADMAP.md](Doc/HISTORIQUE-ET-ROADMAP.md) | Historique consolidé du projet : ce qui a été fait, bugs restants, suggestions, mesures passées et protocole TauriTavern en attente. |
| [Doc/formation/etat-des-lieux-2026-12-20.md](Doc/formation/etat-des-lieux-2026-12-20.md) | État des lieux fonctionnel, priorités, pistes de recherche et feuille de route (20/12/2026). |
| [Doc/formation/audit-complet-2026-12-22.md](Doc/formation/audit-complet-2026-12-22.md) | Audit complet : bugs, écarts avec TauriTavern, concurrence, recherche, reste à faire et idées classées (22/12/2026). |
| [Doc/HISTORIQUE-ET-ROADMAP.md](Doc/HISTORIQUE-ET-ROADMAP.md) §10 | Audit du 1er janvier 2027 (workflow multi-agent) : 6 bugs Majeurs, 37 Mineurs, points connus confirmés, documentation et tests à corriger. |
| [Doc/HISTORIQUE-ET-ROADMAP.md](Doc/HISTORIQUE-ET-ROADMAP.md) §14 | Audit du 1er janvier 2027, 2e passe (après correctifs et portages VectFox 4.1.28 → 4.1.50) : 3 bugs Majeurs, 22 Mineurs, 9 Info ; 4 findings réfutés par la vérification ; 25 correctifs (un commit par finding) en §14.9. |
| [Doc/HISTORIQUE-ET-ROADMAP.md](Doc/HISTORIQUE-ET-ROADMAP.md) §15 | Portage VectFox 4.1.51 → 4.1.59 (2 janvier 2027) : StoryArc Entity (personnes, lieux, concepts), mots courants, tri des noms par le modèle de liens, noms fusionnés, export/import/copie de branche ; 9 commits fonctionnels + 2 correctifs fork. |
| [Doc/formation/parcours-ia-llm.md](Doc/formation/parcours-ia-llm.md) | Parcours de formation IA/LLM en 8 modules, exercices, glossaire et guide de diagnostic. |
| [Doc/formation/bibliographie-llm-rp.md](Doc/formation/bibliographie-llm-rp.md) | Bibliographie annotée : mémoire longue, RAG, agents et jeu de rôle. |
| [Doc/formation/recall-lab-runs-2026-12-20.md](Doc/formation/recall-lab-runs-2026-12-20.md) | Runs Recall Lab réels des 19–20/12/2026 : 14 rapports, 5 jeux, résultats et limites. |
| [Doc/formation/recall-lab-protocol-2026-12-20.md](Doc/formation/recall-lab-protocol-2026-12-20.md) | Protocole contrôlé : validation du harnais, matrice v3/v4/v5, overrides reproductibles, reste extraction/génération. |
| [Doc/formation/recall-lab-protocol-results-2026-12-20.json](Doc/formation/recall-lab-protocol-results-2026-12-20.json) | Résultats bruts des 20 configurations × 3 jeux. |
| [Doc/formation/recall-lab-extraction-2026-12-20.md](Doc/formation/recall-lab-extraction-2026-12-20.md) | Micro-A/B d'extraction consciente : 13 fenêtres deepseek, 2 fenêtres GPT-6 Luna, skips/liens/coûts. |
| [Doc/formation/recall-lab-extraction-results-2026-12-20.json](Doc/formation/recall-lab-extraction-results-2026-12-20.json) | Résultats bruts de l'A/B d'extraction. |
| [Doc/formation/recall-lab-generation-2026-12-20.md](Doc/formation/recall-lab-generation-2026-12-20.md) | Micro-test de génération partiel : 2 questions, blocage du fournisseur, limites. |
| [Doc/formation/recall-lab-generation-results-2026-12-20.json](Doc/formation/recall-lab-generation-results-2026-12-20.json) | Résultats bruts du micro-test de génération. |
| [Doc/formation/recall-lab-gemma-2026-12-20.md](Doc/formation/recall-lab-gemma-2026-12-20.md) | Suivi Gemma 4 IT : 13 fenêtres d'extraction, 4 questions de génération, sans Glistening Gem/nokeep. |
| [Doc/formation/recall-lab-gemma-results-2026-12-20.json](Doc/formation/recall-lab-gemma-results-2026-12-20.json) | Résultats bruts du suivi Gemma. |
| [Doc/formation/recall-lab-thinking-2026-12-20.md](Doc/formation/recall-lab-thinking-2026-12-20.md) | Muse Ember 1.1 et GLM 5.3 Flash, avec/sans thinking, sans Glistening Gem/nokeep. |
| [Doc/formation/recall-lab-thinking-results-2026-12-20.json](Doc/formation/recall-lab-thinking-results-2026-12-20.json) | Résultats bruts du test Muse/GLM. |
| [Doc/formation/recall-lab-deepseek-1214-2026-12-20.md](Doc/formation/recall-lab-deepseek-1214-2026-12-20.md) | DeepSeek 1214 / 1214-uncensored, avec/sans thinking, sans Glistening Gem/nokeep. |
| [Doc/formation/recall-lab-deepseek-1214-results-2026-12-20.json](Doc/formation/recall-lab-deepseek-1214-results-2026-12-20.json) | Résultats bruts du test DeepSeek 1214. |
| [Doc/formation/recall-lab-known-2026-12-20.md](Doc/formation/recall-lab-known-2026-12-20.md) | Test synthétique `known` : le skip fonctionne sur 64–65 et 92–93. |
| [Doc/formation/recall-lab-known-results-2026-12-20.json](Doc/formation/recall-lab-known-results-2026-12-20.json) | Résultats bruts du test `known`. |
| [Doc/formation/runbook-rp-ab-2026-12-20.md](Doc/formation/runbook-rp-ab-2026-12-20.md) | Runbook TauriTavern pas à pas pour le RP A/B de la mémoire consciente. |
| [Doc/formation/recall-lab-rp-headless-2026-12-20.md](Doc/formation/recall-lab-rp-headless-2026-12-20.md) | Boucle RP headless A/B : 6 tours neufs, 0 `known`, 0 `updates`. |
| [Doc/formation/recall-lab-rp-headless-results-2026-12-20.json](Doc/formation/recall-lab-rp-headless-results-2026-12-20.json) | Résultats bruts de la boucle RP headless. |
| [Doc/formation/recall-lab-rp-long-2026-12-20.md](Doc/formation/recall-lab-rp-long-2026-12-20.md) | Boucle RP longue avec rappels volontaires : 15 tours, 1 `updates`, 0 `known`. |
| [Doc/formation/recall-lab-rp-long-results-2026-12-20.json](Doc/formation/recall-lab-rp-long-results-2026-12-20.json) | Résultats bruts de la boucle RP longue. |
| [Doc/formation/bug-audit-2026-12-20.md](Doc/formation/bug-audit-2026-12-20.md) | Audit de bugs mémoire consciente/`updates` : correctifs et points restants. |
| [Doc/formation/updates-au-rappel-2026-12-20.md](Doc/formation/updates-au-rappel-2026-12-20.md) | Lecture de `updates` au rappel : marques `superseded_by`/`updates`, remplaçant tiré, StoryArc, Recall Lab résolu. |
| [Doc/formation/recall-lab-updates-rp-2026-12-20.md](Doc/formation/recall-lab-updates-rp-2026-12-20.md) | Boucle RP `updates` et rappel : 9 liens, 8 cibles, 8/8 résolues ; limites des branches multiples. |
| [Doc/formation/recall-lab-updates-rp-results-2026-12-20.json](Doc/formation/recall-lab-updates-rp-results-2026-12-20.json) | Résultats bruts de la boucle RP `updates` et rappel (transcript, événements, liens, blocs). |
| [Doc/developers/public-api.md](Doc/developers/public-api.md) | API publique pour les extensions. |
| [Doc/getting-started/qdrant-local.md](Doc/getting-started/qdrant-local.md) | Installer Qdrant localement. |
| [Doc/technical/auto-sync.md](Doc/technical/auto-sync.md) | L’auto-sync, et comment EventBase sait ce qu’il a lu. |
| [Doc/technical/hybrid-backend-comparison.md](Doc/technical/hybrid-backend-comparison.md) | La recherche hybride : les trois chemins, de l’intérieur. |
| [Doc/technical/collection_helper.md](Doc/technical/collection_helper.md), [Doc/technical/dev_helper.md](Doc/technical/dev_helper.md) | Notes internes de développement. |

### Vérification

Prérequis : **Node ≥ 24** (`.nvmrc` = 24, `engines.node >= 24` dans `package.json`) ; la suite est validée sous **Node 24.12.0 et Node 26.15.1**. Puis `npm ci`.

```bash
npm ci
npm test
```

Lance ESLint, knip (deux fois : tout le dépôt, puis le code livré seul avec `--production`), la détection de doublons, les contrôles du graphe d’imports, les contrôles hôte et la suite Vitest. **La sortie de `npm test` fait foi.**

Dernier relevé complet le 02/01/2027 (Node 26.15.1), après l’audit du 1er janvier, ses 43 correctifs, la deuxième vague (points connus ouverts, findings Info et observations), le portage sélectif VectFox 4.1.28 → 4.1.50 (complément LoreBase, cluster EventBase et Jev par parties inclus), les correctifs de la 2e passe d’audit (3 Majeurs et 22 Mineurs, un commit par finding) et le portage VectFox 4.1.51 → 4.1.59 (StoryArc Entity : catégories, mots courants, tri des noms ; 9 commits fonctionnels) :

```text
417 fichiers de tests passés, 1 ignoré (418)
7 999 tests passés, 6 ignorés (8 005)
```

Couverture remesurée le 02/01/2027 (`npm run test:coverage`, Node 26.15.1) : **lignes 90,30 %, branches 83,81 %, fonctions 93,36 %** hors `src/vendor/` ; **48 planchers OK**, 10 modules UI/mountless rapportés. Les relevés du 01/01 après les correctifs de la 2e passe d’audit (7 719 tests, lignes 90,13 %, branches 83,62 %, fonctions 93,15 %), après le portage Jev par parties (7 641 tests, lignes 90,09 %, branches 83,53 %, fonctions 93,17 %), après le cluster EventBase (7 556 tests, lignes 90,05 %, branches 83,46 %, fonctions 93,10 %), après le complément LoreBase (7 483 tests, lignes 89,96 %, branches 83,34 %, fonctions 93,06 %), après le premier portage (7 416 tests, lignes 89,93 %, branches 83,29 %, fonctions 93,04 %), après la première vague (7 203 tests, lignes 89,45 %, branches 83,00 %, fonctions 92,80 %), du 29/12 (7 041 tests, lignes 89,24 %, branches 82,74 %, fonctions 92,70 %) et du 18/12 restent ci-dessous pour mémoire.

Relevé du 01/01/2027 après la première vague (43 correctifs) :

```text
409 fichiers de tests passés, 1 ignoré (410)
7 203 tests passés, 6 ignorés (7 209)
```

Relevé du 29/12/2026 (Node 26.15.1), après la vague d’audit, ses correctifs, le préréglage Essai et les liens StoryArc automatiques :

```text
409 fichiers de tests passés, 1 ignoré (410)
7 041 tests passés, 6 ignorés (7 047)
```

Couverture remesurée le 24/12/2026 (`npm run test:coverage`, Node 26.15.1) : **lignes 89,24 %, branches 82,74 %, fonctions 92,70 %** hors `src/vendor/` ; **48 planchers OK**, 10 modules UI/mountless rapportés. Le relevé du 18/12 reste ci-dessous pour mémoire.

Couverture du relevé du 18/12 (`npm run test:coverage`, Node 24.12.0) : **lignes 85,22 %, instructions 84,54 %, branches 79,99 %, fonctions 90,00 %** hors `src/vendor/`, au-dessus des seuils globaux de `vitest.config.js` (lignes 78 %, instructions 79 %, branches 74 %, fonctions 85 %). En plus de ces seuils, `npm run check:coverage-floors` (`tools/check-coverage-floors.mjs`) vérifie **48 modules critiques** — 42 modules historiques + `eventbase-deleted-messages-core.js` + les 5 modules `recall-lab/*`, dont `retrieval-trace.js` (100 % lignes, 98,7 % branches) — et rapporte 10 modules UI/mountless sans plancher. `npm run test:coverage` enchaîne Vitest avec couverture puis ce contrôle ; il est OK sur le relevé du 18/12.

Les contrôles `host-imports` et `profile-request-signal` demandent un checkout SillyTavern (variable `ST_ROOT`, ou un dossier voisin). En local, sans lui, ils sont ignorés avec un avertissement visible ; avec `CI=true`, ils échouent. La CI GitHub ([.github/workflows/phase0-ci.yml](.github/workflows/phase0-ci.yml)) lance `npm test` contre un SillyTavern épinglé (1.19.1), `npm audit --omit=dev --audit-level=high`, la couverture et les planchers par module, puis le replay Chromium ; le job `webkit-replay` (headless Xvfb, expérimental/non bloquant dans le workflow) a tourné vert. **Les Phases 0, 1A et 1B sont poussées (code et documentation) : `c68a483c` (run `50160342483`), `125510f9` (run `50171441289`), `88e9e30d` (run `50172520866`), `81dca871` (run `50352149325`) et `53fe33d4` (run `50356207737`) sont verts sur `phase0` et `webkit-replay` ; le workflow est inchangé ; la suite e2e reste commentée/planifiée.** Les tests `credential-safety` vérifient que seul `builtin-credentials.js` lit `/api/secrets/find`, que seuls les modules du shim (embeddings, Jev) envoient un en-tête `Authorization`, et qu’aucune clé n’est un réglage VectTauri. Le contrôle du graphe d’imports refuse aussi tout fichier sous les anciens dossiers racine `core/`, `backends/`, `providers/` et `utils/`, supprimés.

Les scénarios RP suivants utilisent des données de test et peuvent tourner sans chat réel. Le scénario long vérifie sept éléments de continuité jusqu’à 12 000 messages. Les deux navigateurs vérifient notamment le budget et la sauvegarde locale. WebKitGTK demande un environnement graphique et les bibliothèques WebKitGTK. Chromium utilise Playwright.

```bash
npm run test:rp:long
npm run test:rp:webkit
npm run test:rp:chromium
```

Ces essais ne valident pas la connexion à un fournisseur réel dans TauriTavern. Lors du dernier contrôle local, les deux vérifications dépendant de `ST_ROOT` ont été ignorées. Voir le [banc d’essai RP](Doc/HISTORIQUE-ET-ROADMAP.md) et le [rapport sur les diagnostics RP](Doc/HISTORIQUE-ET-ROADMAP.md).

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
| `1ad8efd` | Import des métadonnées de collection corrigé dans `core/eventbase-pins.js` (dossier supprimé depuis). |
| `bd59ca3` | Portage depuis `vectfox/alpha` (→ 3.6.280) : Entity-Lore, Chunk Visualizer, ordre des écritures EventBase, groupe `eventBase` de l’API publique. |
| `b7d742c` | Parité du shim intégré avec Similharity-Plugin-Dev `7927b32` : ordre des écritures, sécurité des requêtes, Qdrant. |
| `e4718f9` | Clés OpenAI-compatible, OpenRouter et Jev dans le shim intégré, copie locale des clés. |
| `a18b11e` | Menu **Reasoning effort** (Low et Model default ajoutés). |
| `f15bf3f` | Jev utilise la copie locale de la clé avant de demander l’hôte. |
| `012851d` | Champ **Jev API key** sous TauriTavern, refus de l’hôte mémorisé pour la session. |
| `5afbbfe` | Portage depuis `vectfox/alpha` jusqu’à `68a6d663` (3.6.295) : slash commands, Search memory on each reply, écritures LoreBase et Entity-Lore de l’API publique, High Accuracy. |
| `a8724ec` | Portage depuis `vectfox/alpha` jusqu’à `29cfe7df` (3.6.304) : images de l’exemple StoryArc. |
| *(ce commit)* | Portage depuis `vectfox/Dev` jusqu’à `c4e3cf74` (**VectFox 4.0.0**) : descriptions LoreBase, High Accuracy qui les lit, export/import d’un lorebook entier, Allow again / Disallow again, concepts et `sub_tags` de l’événement (schéma 1.4), onglet Entity réduit aux personnes, ghosting sur les messages lus, empreinte de message sur les mots, attente de l’auto-sync, valeurs réimposées une fois à la mise à jour, nettoyage de 8 réglages morts ; parité du shim intégré avec **Similharity 4.0.0**. |
| `78354f06..d2d1c4a6` | Portage de 8 commits VectFox postérieurs à 4.0.0 : toast jaune quand le bloc mémoire est coupé, clés masquées dans les erreurs, premiers réglages OpenRouter / Ollama / Jev (`jev-latest`), pages de doc search et StoryArc. |
| `de0d3630..8544a694` | Phase 0 : classement réparé sur Standard (vecteurs côté hôte, BM25 actif), Qdrant Cloud avec la clé de la page Core, diagnostics qui ne demandent plus d’installer un plugin, trace du cache de prompt LoreBase. |
| `0f7c7aa9..026f7b39` | Phase 1 : étapes de réponse en parallèle, cache d’embeddings (LRU 256, une requête par texte), plafond **Search pieces**, liens StoryArc par lots de 5, passe IDF par tranches, Database Browser paginé, récapitulatif filtré côté serveur. |
| *(H0)* | Reprise de l’audit de décembre 2026 : Last retrieval relu sous l’UUID du chat avec les composantes du score ; Core Facts sur le backend en cours (Qdrant Cloud compris), lus par identifiants, bornés par le timeout, auto-épinglage, dédoublonnage et cache invalidé ; Story State retiré du prompt quand il est coupé, éditeur de note et Undo, toast de bloc coupé pour Core Facts et Story State ; Diagnostics Qdrant Cloud avec la clé, boîte de clé Qdrant (état, suppression, migration), repli HTTP natif de Tauri ; Standard : hashes, recherche multi-collections, purge et scores natifs par le shim ; cache d’embeddings unique, isolé par appelant ; course de la passe IDF corrigée ; StoryArc mis en cache par session ; suppression des 48 fichiers hérités `core/`, `backends/`, `providers/`, `utils/`. |
| `1d14e3a9` | Portage depuis `vectfox/Dev` de 4.0.0 à **4.1.9** et de Similharity **4.0.2** : exécutions minutées (une étape lente ou en échec est nommée dans le toast, et la fin d’une exécution annule ses requêtes), vue **Standard / Advanced**, annulation dans le transport intégré. |
| `bc6d5e8b`, `c1b6fb3c` | L’annulation d’un appelant n’interrompt plus un embedding partagé ; les recherches StoryArc respectent **Search pieces**. |
| `3f808c03` | Les vecteurs LoreBase sont bien supprimés de Qdrant ; les épingles Core Facts suivent une branche et une fenêtre relue ; l’insertion Qdrant n’utilise plus le cache des requêtes ; Stop et le délai agissent pendant une insertion. |
| `52bd723f` | Portage de VectFox **4.1.10** et **4.1.11** : identifiants masqués dans les URL affichées, barre de navigation élargie avec une grande police. |
| `c114f69c`, `acb1abf3` | Caches d’embeddings, StoryArc et Core Facts : plus rien d’annulé, de dégradé ou de périmé n’est gardé ; un événement épinglé n’est injecté qu’une fois ; la lecture du Summarizer s’arrête avec son exécution. |
| `9cf85a31` | Portage de VectFox **4.1.12** à **4.1.19** et de Similharity **4.0.5** : file d’appels équitable par connexion (les appels d’une réponse d’abord), Gemini Decision pour Jev, toasts des pannes Qdrant. |
| `port/vectfox-dev-4.1.50` | Portage sélectif de VectFox **4.1.28** à **4.1.50** (branche de portage, 12 commits) : High Accuracy qui lit la scène entière et nomme une entrée sans titre par ses premiers mots, comptage des alphabets non latins, erreur HTML affichée par son titre, **Try a pick** avec son propre toast, ghosting qui garde son record de fenêtres et prévient des messages non lus laissés dans le prompt, toasts de position sauvegardée revenue en arrière et de collection vide, toast de mémoire coupée qui nomme le réglage à baisser, mots-clés à crochets stockés une seule fois, **Max tokens** d’Entity-Lore dans la vue Advanced, rôle **System / User / Assistant** des blocs in-chat, et parité du shim intégré avec **Similharity 4.0.6** (décisions LoreBase en erreur → 500). Adapté à VectTauri : cinq blocs in-chat passent par `src/shared/prompt-block-placement.js`, les runs Entity-Lore comptent leurs appels déjà en vol annulés selon la sémantique du fork, et les toasts/diagnostics gardent les réglages et libellés propres au fork. Sont laissés pour un portage dédié : budget World Info par pick (`0b8a1f52`), parties Jev (`e75a7e90`), cluster EventBase (`c4ee911e`, `5329884a`, `efe1e0b7`, `368a4814`, `a475dcad`, `726690b4`, `0677e48d`), lecture du scan par le testeur LoreBase (`2e1f5db0`, `2f4da81a`) et sync GUI-DNA (`91d29bf4`). |
| *(port 4.1.27)* | Portage de VectFox **4.1.20** à **4.1.27** : Stop n’envoie plus aucun appel en attente (liens StoryArc, clés LoreBase, Entity-Lore), panneau Entity-Lore qui compte les noms restants, note de Jev dans la file de son profil, branche ou checkpoint annoncé comme une nouvelle histoire (carte AutoSync, toast, question avant la première lecture, Cancel par défaut), import et fork par l’insertion du backend qui gardent vecteurs, données et hash exportés. Adapté à VectTauri : liens StoryArc toujours par lots de 5, un seul toast de modèle invalide par lot, vecteurs copiés transmis à TauriTavern par le transport intégré, **Auto-sync new chats** sans effet dans une branche. |
| `e1a6e13d` (PR #1) | Correctifs de l’audit du 12/12/2026 (« Phase 0 + Lot A ») : **Re-rank in Qdrant** off par défaut (il ne classe pas comme VectTauri à poids égaux) ; BM25 qui compte enfin les répétitions d’un mot, et mot absent du corpus qui garde un poids ; poids corrigés quand Standard ne renvoie pas de score ; changement d’hôte, de port ou d’URL Qdrant appliqué tout de suite ; aucune collection retirée sur une erreur 5xx passagère ; vecteurs d’un autre modèle d’embedding ignorés à la recherche ; import qui remplace une collection restaurable et export tronqué signalé ; Jieba classique fourni avec l’extension (plus de CDN) ; anciennes clés Custom / Electron Hub déplacées vers le stockage des secrets ; confirmation pour `/vf-search` et `/vf-enable` ; délai de 60 s sur les lectures de collections ; Agent Mode ne paie plus son planificateur sans collection à interroger ; CI GitHub avec SillyTavern et planchers de couverture. Sans rapport avec la « Phase 0 » de `de0d3630..8544a694`. |
| `3b3d8272`, `e35df879`, `b84dcaeb` | Profils de contexte, mesures par bloc, doublons et conflits de canon, suggestions LoreBase et budgets par scène. |
| `7aa4deca`, `61fcb41b` | Diagnostics RP, édition des relations, profils jusqu’à 1M, estimation du coût et découpage selon les tokens. |
| `5db0c9ae`, `997c6d4f`, `c6eab6d3` | Démarrage automatique, reprise des lectures, suivi des appels et de la couverture, profils par personnage et univers. |
| `a37afe23`, `f60a82c3` | Flashbacks, fenêtres chevauchantes, empreintes des messages et évolution des personnages par branche. |
| `cb78c137` | Tableau de bord, niveaux de mémoire, consolidation, isolation, détails sensoriels, routage, plafonds locaux, sauvegardes, comparaison de classements et français partiel. |
| Réglages de continuité | Activation des huit options recommandées et migration unique par paire. |
| `6daaec23` | Phase 1 de l’audit du 14/12/2026 : le magasin intégré refuse d’écrire dans les réglages tant que le store TauriTavern n’est pas prêt (plus de données scindées entre deux stockages, clés jamais en clair dans settings.json) ; les toasts VectTauri s’affichent toujours en texte brut ; l’import d’un fichier se lit en continu avec progression et annulation, parsé dans un worker quand il est disponible. |
| `be92c41e..1041cf4b` | Phase 2 : la rareté de mots de toute la collection est servie depuis le cache pendant un recalcul en arrière-plan (au lieu d’être reconstruite à chaque tour) ; lectures, inserts et purges du magasin intégré par lots concurrents limités ; cache des collections borné par LRU (réglage **Cached collections**) ; protocole de mesures TauriTavern documenté ; CI épinglée sur ubuntu-24.04. |
| `44daf9bc..bdc21bd7` | Phases 3 à 5 : timeouts des sélecteurs de modèles et rendu dédupliqué ; phrase de cadrage fixe avant les souvenirs injectés (voir [Page RAG](#page-rag)) ; suppression de dix réglages morts et migration de nettoyage ; validation complète (suite, couverture, replays Chromium et WebKit). |
| `0cfff8db..29a1f599` | Correctifs du 15/12 : raisonnement DeepSeek sur les routes Custom (NanoGPT) ; attente de l’index `change_number` avant le démarrage des compteurs Qdrant sur une nouvelle collection. |
| `c68a483c` | Phase 0 du 17/12/2026 : Recall Lab v0 (**Action → Checks**), verrou de base Node 24 / planchers de couverture, correctif de suppression en fin de chat (snapshot par collection, file sérialisée), contrat de vérité documentaire (`tests/docs-truth.test.js`) ; CI GitHub verte (`phase0` + `webkit-replay`, run 50160342483). |
| `125510f9` | Phase 1A du 17/12/2026 : trace finale Last retrieval, refus de purge visible sur la page AutoSync, compteurs d’embeddings et de cache dans Backend health, dédup par similarité brute ; CI GitHub verte (`phase0` + `webkit-replay`, run 50171441289). Détail dans [Doc/HISTORIQUE-ET-ROADMAP.md](Doc/HISTORIQUE-ET-ROADMAP.md) §1.9. |
| `81dca871` | Phase 1B du 18/12/2026 : StoryArc dans le budget mémoire par lignes entières (tête + première ligne protégées), `contextReport().memoryBudget` et carte **Memory budget (bytes)**, refus de purge par événement (`eventKeys`/`eventCount`, `/vf-status`, notice et pastilles **Kept after deleted end**), tokens d’embeddings rapportés ; CI GitHub verte (`phase0` + `webkit-replay`, run 50352149325). Détail dans [Doc/HISTORIQUE-ET-ROADMAP.md](Doc/HISTORIQUE-ET-ROADMAP.md) §1.10. |
| `ccc8c0ef..8d6a87a5` | Vague d’audit du 23/12/2026 : source des souvenirs (Chunk Visualizer, Where were we?), outils mémoire pour l’agent TauriTavern, causes des manqués Recall Lab, correctifs de justesse (lorebook vivant, Entity-Lore, liens `updates`, Carry over de groupe, Story State, mots-clés, ReDoS, épingles/liens sur fenêtre relue, fenêtres vides de fork, étiquettes de banc), robustesse (suppression/fork, export/import, store, reçu média, Copy report, check Vector Storage, injection des événements importés), délai LoreBase réglable, confirmation « One shared collection » et premiers leviers déterministes (retries bornés, vecteurs stockés StoryArc, requêtes planner dédupliquées, cache OpenRouter). Détail et limites : [Doc/HISTORIQUE-ET-ROADMAP.md](Doc/HISTORIQUE-ET-ROADMAP.md) §9. |

Le commit de documentation `53fe33d4` **suit** le commit de code `81dca871` ; la CI est verte pour les deux : run `50352149325` (code) et run `50356207737` (documentation).

---

## Crédits

- **KritBlade** — VectFox et Similharity, dont VectTauri reprend l’architecture et les fonctionnalités.
- **Coneja Chibi** — VectHare, projet initial.
- **Darkatse** — TauriTavern.
- **Lunarcade Digital / Samsli69** — adaptation VectTauri.

Licence **AGPL-3.0** : voir [LICENSE](LICENSE).
