# VectTauri — mémoire longue durée pour TauriTavern

> Fork de **VectFox alpha** (KritBlade), adapté à **TauriTavern**. VectTauri reprend toutes les fonctionnalités de VectFox jusqu’à la version **3.6.295** (`vectfox/alpha` `68a6d663`) et y ajoute un transport Similharity intégré au WebView (aucun plugin serveur à installer), Qdrant en direct, des appels d’embedding et de Jev depuis le WebView, Story State, Core Facts et Last retrieval.
>
> **Compatibilité :** l’objet public reste nommé `VectFox`, les événements gardent le préfixe `vectfox_*`, les slash commands restent `/vf-*` et les identifiants d’interface gardent le préfixe `VectFox_`. Les extensions écrites pour l’API publique de VectFox fonctionnent donc sans changement. Seuls les réglages sont stockés sous `extension_settings.vecttauri`.

---

## Sommaire

1. [Ce que fait VectTauri](#ce-que-fait-vecttauri)
2. [Comment ça marche](#comment-ça-marche)
3. [Installation dans TauriTavern](#installation-dans-tauritavern)
4. [Premier démarrage, pas à pas](#premier-démarrage-pas-à-pas)
5. [L’interface](#linterface)
6. [Page Action](#page-action)
7. [Page Core](#page-core)
8. [Page ChatHistory](#page-chathistory)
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
text:           Tav et Astarion achètent une armure à la Porte de Baldur. Astarion se moque des prix.
                Tav achète un plastron de cuir pour 80 po.
DateTime:       1492-08-15T14:00:00
cause:          Tav avait besoin d’une meilleure armure avant l’expédition
result:         Tav porte le plastron ; 80 po dépensées sur la caisse commune
characters:     [Tav, Astarion]
locations:      [Porte de Baldur, quartier des Sorcelleries]
items:          [plastron de cuir, 80 po]
concepts:       [achat d’armure, économie du groupe]
keywords:       [armure, cuir, plastron, or, achats]
open_threads:   [préparation de l’expédition]
should_persist: false
```

Autour de cette mémoire, VectTauri propose :

| Fonction | But |
|---|---|
| **EventBase** | Extraire, stocker et retrouver les événements de la conversation. |
| **Summarizer Injection** | Garantir que les N derniers événements sont toujours dans le prompt. |
| **Ghosting** | Retirer du prompt les vieux messages déjà mémorisés, pour économiser des tokens. |
| **Agent Mode** | Un petit LLM planifie des recherches sous plusieurs angles (Qdrant). |
| **StoryArc** | Suivre les fils narratifs et relier les événements entre eux pour répondre aux questions sur le passé. |
| **LoreBase** | Laisser un LLM choisir les entrées de lorebook utiles à chaque réponse, au lieu des seuls mots-clés. |
| **Entity-Lore** | Écrire automatiquement une entrée de lorebook pour chaque personnage nommé récurrent. |
| **Story State** *(VectTauri)* | Une note courte sur la situation actuelle, injectée à chaque réponse. |
| **Core Facts** *(VectTauri)* | Des événements épinglés, toujours injectés. |
| **Last retrieval** *(VectTauri)* | Voir ce qui a été injecté ou écarté à la dernière réponse, et pourquoi. |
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
| Portée des mots-clés | Les ~100 meilleurs candidats vectoriels | Les ~100 meilleurs candidats vectoriels | **Toute la collection** (index sparse) |
| Fusion | Somme pondérée dans le navigateur | RRF + bonus double signal dans le navigateur | RRF côté serveur, en un seul appel |
| Re-rank importance/fraîcheur | Navigateur | Navigateur | Serveur (Qdrant ≥ 1.13) |
| Agent Mode | Non | Non | Oui |
| Échelle | Quelques centaines d’événements | Quelques centaines d’événements | Des milliers et plus |

| Réglage | Chemin obtenu |
|---|---|
| Backend **Standard** + Keyword scoring **BM25** | A1 |
| Backend **Standard** + Keyword scoring **Hybrid** (défaut) | A2 |
| Backend **Qdrant** | A3 |

**Recommandation :** Qdrant (A3) dès que la conversation dépasse quelques centaines de messages. A3 retrouve un mot rare enfoui dans un seul événement ancien, alors que A1/A2 ne le voient que s’il figure déjà parmi les candidats vectoriels.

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
2. **Core → Vector backend** : **Standard** pour démarrer ou pour un petit chat ; **Qdrant** pour les grandes conversations (hôte `127.0.0.1`, port `6333`, puis **Test connection**). VectTauri a été validé avec Qdrant `1.20.2`. Installation de Qdrant : [Doc/getting-started/qdrant-local.md](Doc/getting-started/qdrant-local.md).
3. **Core → Embedding** : choisir le fournisseur ou **SillyTavern profile**, puis **Test connection**. Recommandé : `baai/bge-m3` ou `qwen/qwen3-embedding-8b` via OpenRouter (très bon marché, multilingue). C’est le modèle le plus important pour la qualité du rappel. **Ne changez plus de modèle** après la première vectorisation d’une collection.
4. **Core → EventBase model** : choisir le profil du LLM qui écrit les événements, puis **Test connection**. Modèles rapides et économiques : `openai/gpt-4o-mini`, `google/gemini-3.1-flash-lite`. Réglez **Reasoning effort** selon ce que votre modèle accepte.
5. **Core → Keywords → CJK tokenizer** : choisir la langue de l’histoire **avant** de vectoriser. Les événements sont toujours écrits dans la langue du chat ; ce réglage ne change que le découpage des mots-clés.
6. **Action → Vectorize content → Chat → Vectorize** : construit la première collection. **Obligatoire** une fois par chat.
7. **AutoSync → Auto-sync this chat** : garde la collection à jour automatiquement. Sinon, **Action → Sync chat** à la main, ou `/vf-sync`.
8. *(Optionnel)* **AutoSync → Summarizer Injection**, puis **Ghosting**.
9. *(Optionnel)* **WorldInfo → LoreBase** et **Entity-Lore** (Qdrant requis).
10. *(Optionnel)* **AgentMode** ou **StoryArc** une fois que le reste fonctionne.

Le reste fonctionne bien avec les valeurs par défaut.

**Disabled** est le premier choix de chaque liste de profils (EventBase model, Agent Mode, StoryArc, LoreBase, Jev) : il efface le profil de ce modèle, qui n’est alors plus appelé.

---

## L’interface

Le panneau est découpé en pages :

| Page | Contenu |
|---|---|
| **Action** | Interrupteur général, vectorisation, synchronisation, Database Browser, nettoyage du texte, diagnostics, debug, données stockées. |
| **Core** | Backend vectoriel, embedding, modèle EventBase, récupération, position d’injection, scoring des mots-clés, tokenizer. |
| **ChatHistory** | Extraction EventBase, récupération, poids du re-rank, prompt d’extraction, Story State, Core Facts, Last retrieval. |
| **AutoSync** | Synchronisation automatique, collection utilisée dans ce chat, Summarizer Injection, Ghosting. |
| **WorldInfo** | LoreBase (lorebooks, modèle, testeur) et Entity-Lore. |
| **RAG** | Texte et balise XML autour de la mémoire injectée. |
| **AgentMode** | Planificateur de recherches. |
| **StoryArc** | Mode StoryArc, liens entre événements, graphe, entités. |
| **PublicAPI** *(Development)* | Marque des requêtes LLM, réponses aux autres extensions. |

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
| **Backend health** | Compteurs en direct du backend vectoriel. |
| **Query Tester** | Tapez un message : affiche ce qu’EventBase injecterait, ou pourquoi il ne trouve rien. Rien n’est envoyé. Idéal pour régler les seuils. |
| **Summarizer preview** | Affiche le bloc Summarizer qui serait injecté ce tour-ci, sans l’injecter. |

### Debug

- **Console verbosity** : Off, Lifecycle, Verbose, Trace. Erreurs et avertissements s’affichent toujours.
- Journaux ciblés : **Injection** (ce qui est injecté, où et pourquoi), **Raw LLM reply** (réponse brute du modèle pour chaque fenêtre EventBase), **Agent Mode** (plans et résultats du planificateur), **Qdrant backend**.
- **Compare re-rank** : avec le re-rank natif, exécute aussi le re-rank JS et journalise l’écart (double le coût). **Compare per event** ajoute le détail par événement.

### Stored data

- **Purge everything** : supprime tous les vecteurs locaux et réinitialise les réglages (confirmation demandée ; rechargez ensuite la page).
- **Clean up corrupted** : supprime les collections que VectTauri ne peut pas lire, ainsi que les collections `file_*` propres à TauriTavern (pièces jointes de la Data Bank), après confirmation.
- **Clean up locks** : retire les verrous qui pointent vers des chats ou personnages disparus (collections et lorebooks).

---

## Page Core

### Vector backend

| Réglage | Usage |
|---|---|
| **Backend** | **Standard** (Vectra, stocké par TauriTavern, rien à installer) ou **Qdrant** (base vectorielle, chemin A3). |
| **Host / Port** | Adresse de votre serveur Qdrant local (`127.0.0.1:6333` par défaut). |
| **Use Qdrant Cloud** | Affiché mais **non pris en charge sous VectTauri** (voir [Limites](#limites-actuelles)). |
| **One shared collection** | Tous les chats dans une seule collection (`vecttauri_main`), séparés par filtres. Off : une collection par chat. |

### Embedding

**But :** le modèle qui transforme le texte en vecteurs. ⚠️ Changer de fournisseur ou de modèle après vectorisation casse la récupération : il faut revectoriser.

| Réglage | Usage |
|---|---|
| **Provider** | SillyTavern profile, Transformers (local), Ollama, OpenRouter, vLLM. |
| **Ollama URL / Model / Keep model in memory** | Pour Ollama : URL propre ou celle de TauriTavern, modèle, garder le modèle chargé entre les appels. |
| **vLLM URL / Model / API key** | Pour vLLM ou tout serveur compatible OpenAI (ex. NanoGPT). La clé est aussi copiée localement pour le shim. |
| **OpenRouter Model / API key** | Modèle d’embedding OpenRouter (défaut `openai/text-embedding-3-large`). |
| **Max calls / Per seconds** | Limite de débit des appels d’embedding. `0` : aucune limite. Les fournisseurs locaux ne sont jamais limités. |
| **Group embedding calls** | Une requête par lot (moins cher). **Décochez-le** si vous voyez des timeouts ou des `500` sur des lots entiers : une requête par texte isole l’élément bloqué. |
| **Insert batch size** | Textes par requête d’embedding (défaut 50). |
| **Hedge slow calls** | Une requête muette depuis 15 s est renvoyée sur une connexion neuve ; la première réponse gagne. OpenRouter et vLLM uniquement. Laissez-le actif. |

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
| **Dedup window gap** | Des événements semblables (même type, même distribution) à moins de N messages d’écart comptent pour un. Défaut 10. |
| **Anchor boost** | Bonus pour un événement dont un mot-clé figure dans votre dernier message (défaut 0,20). |
| **Retrieval timeout (ms)** | Combien de temps un tour attend la mémoire avant de partir sans elle. |
| **Re-rank in Qdrant** | Qdrant pondère importance, persistance et fraîcheur dans sa propre requête (Qdrant 1.13+). |
| **Toast when a search starts / Toast with the result count** | Notifications de recherche. |

### Injection

- **Position** : *Before main prompt*, *After main prompt* ou *In chat, at a depth*. **In chat** garde la partie du prompt au-dessus du chat cacheable chez le fournisseur ; les deux autres non.
- **Depth** : combien de messages avant la fin du chat les blocs sont insérés (défaut 2).

Tous les blocs VectTauri (mémoire, Summarizer, Core Facts, Story State) vont à cet endroit.

### Keyword scoring

| Réglage | Usage |
|---|---|
| **Method** | **BM25** (re-rank des résultats vectoriels, A1) ou **Hybrid** (fusion vecteur + BM25, A2, défaut). Sur Qdrant, la fusion se fait côté serveur. |
| **BM25 k1 / BM25 b** | Saturation de la répétition (1,2–2,0) et pénalité de longueur (0,75 typique). |
| **Collection-wide word rarity** | Calcule la rareté de chaque mot sur toute la collection (IDF). À couper si c’est lent. |
| **Query keyword budget** | Nombre maximum de mots-clés tirés de la requête, mots CJK d’abord. |
| **Fusion** | **RRF** (par rang, sans réglage) ou **Weighted** (par score, avec **Vector weight** et **Text weight**). **RRF K** : 60 typique. |

### Keywords — CJK tokenizer

Découpage des mots pour BM25 : défaut (Intl.Segmenter, adapté au chinois, au coréen et aux écritures latines), **Jieba** (chinois simplifié), **Jieba TW** (chinois traditionnel), **TinySegmenter** (japonais). Toutes les langues fonctionnent ; anglais, japonais, coréen, chinois traditionnel et simplifié ont une liste de mots vides dédiée.

⚠️ Le tokenizer est **verrouillé dans chaque collection Qdrant** à la première écriture. Le changer ensuite déclenche un avertissement « Tokenizer mismatch » : revenez à l’ancien mode ou revectorisez la collection.

---

## Page ChatHistory

### EventBase extraction

**But :** régler comment le modèle EventBase transforme chaque fenêtre en événements.

| Réglage | Défaut | Usage |
|---|---|---|
| **Min importance to store** | 3 | Les événements notés en dessous sont jetés avant stockage. |
| **Max events per window** | 3 | Maximum d’événements par fenêtre (une scène de remplissage peut en donner zéro). |
| **Temperature** | 0,2 | Envoyée seulement si **Send temperature** est actif. |
| **Max output tokens** | 2048 | À augmenter si l’extraction échoue faute de tokens (modèles qui raisonnent). |
| **Extraction timeout (ms)** | 60000 | Durée maximale d’un appel de fenêtre. |
| **Wait for each batch** | Off | Plus lent mais plus sûr : chaque lot est stocké avant l’extraction du suivant. Off : extraction et insertion en pipeline (~35 % plus rapide). |

### EventBase retrieval

| Réglage | Défaut | Usage |
|---|---|---|
| **Events per reply** | 10 | Événements injectés par réponse, après re-rank. |
| **Min importance to retrieve** | 1 | Les événements notés en dessous ne reviennent jamais. |
| **Similarity threshold** | 0 | Écarte les événements trop peu similaires. S’applique à toutes les recherches (Agent Mode et StoryArc compris). |
| **Injection format** | DenseText | **DenseText** (lignes compactes), **JSONArray** (tous les champs) ou **Summary only** (le minimum). |
| **Core facts to inject** *(VectTauri)* | — | Nombre d’événements épinglés injectés. `0` désactive Core Facts. |
| **Last retrieval** *(VectTauri)* | — | Bouton qui ouvre l’inspecteur de la dernière récupération. |

### EventBase re-rank weights

Quatre poids, enregistrés pour totaliser 1 : **Cosine** (similarité, 0,55), **Importance** (0,20), **Persist** (bonus pour ce qui comptera plus tard, 0,15), **Recency** (fraîcheur, 0,10). **Reset to defaults** les rétablit.

### EventBase extraction prompt

Le prompt complet envoyé pour chaque fenêtre. Vide : prompt intégré (adapté au tokenizer CJK choisi). `{{text}}` marque l’extrait du chat, `{{maxCount}}` le plafond d’événements. **Reset to default** revient au prompt intégré.

### Story State *(VectTauri)*

Voir [Story State](#story-state).

---

## Page AutoSync

### Auto-sync

**But :** garder la collection du chat à jour sans y penser.

| Réglage | Usage |
|---|---|
| **Auto-sync this chat** | Extrait les événements des nouveaux messages. Le chat doit avoir été vectorisé une fois. |
| **Auto-sync window** | Tours de chat par extraction (un tour = votre message et sa réponse). |
| **Toast on extraction** | Toast à chaque nouvelle fenêtre. |
| **Progress window** | Affiche la progression pendant l’auto-sync. |

La ligne d’état indique : pas de chat ouvert, pas encore vectorisé, en pause (VectTauri éteint), désactivé pour ce chat, à jour, en retard, ou chat plus court que ce qu’EventBase a lu. Le dernier tour attend d’être stabilisé avant lecture (pour ne pas lire une réponse qu’on va encore *swiper*).

**Collection in use here** : la collection qu’EventBase lit et écrit dans ce chat, quand plusieurs sont verrouillées dessus. Les autres restent intactes.

### Summarizer Injection

**But :** garantir que l’IA sait toujours ce qui vient de se passer, indépendamment de la pertinence. Les N derniers événements sont injectés à chaque prompt, dans l’ordre du récit, chacun marqué de son ancienneté (« latest turn », « 3 turns ago »).

| Réglage | Défaut | Usage |
|---|---|---|
| **Inject recent events** | Off | Active la fonction ; force l’auto-sync à une fenêtre d’1 tour. |
| **Events to inject** | 15 | Nombre d’événements récents (1–50). |
| **Max size (chars)** | 10000 | Plafond du bloc ; au-delà, les plus anciens sont retirés. `0` : aucun plafond. |
| **Full detail** | On | Ajoute les champs structurés (cause, résultat, personnages, lieux…). |

Prévisualisation : **Action → Summarizer preview**.

### Ghosting

**But :** économiser des tokens. Les anciens messages déjà vectorisés sortent du prompt envoyé ; leurs événements les remplacent. Nécessite Summarizer Injection.

| Réglage | Défaut | Usage |
|---|---|---|
| **Ghost vectorized messages** | Off | Active le ghosting. Le chat et son fichier ne sont **jamais modifiés** ; l’effet est recalculé à chaque tour. |
| **Messages kept verbatim** | 1 | Messages récents gardés tels quels. Plus bas = plus d’économie, mais vérifiez que le rappel suit. |
| **Take out in batches of** | 1 | Au-dessus de 1, attend qu’autant de messages puissent sortir et les retire ensemble : le début du prompt reste identique plusieurs tours, ce qui profite au cache de prompt (DeepSeek, OpenAI). |

Les messages que World Info doit scanner sont toujours conservés, pour que les déclencheurs par mots-clés continuent de fonctionner. Les résumés d’une extension qui se déclare comme *message source* (voir l’API publique) ne sont jamais retirés.

---

## Page WorldInfo : LoreBase et Entity-Lore

### LoreBase

**But :** au lieu de déclencher une entrée de lorebook dès qu’un mot-clé apparaît, LoreBase laisse un modèle **choisir les entrées utiles à la réponse**, et envoie seulement celles-là. Nécessite **Qdrant** et le modèle d’embedding de VectTauri.

**Mise en route :**

1. Configurer la carte **LoreBase model** : son avertissement indique ce qui manque.
2. **Choose entries** : activer les entrées que LoreBase doit gérer, puis fermer l’écran.
3. Activer **Use LoreBase** : VectTauri propose d’écrire les clés et vecteurs des entrées ; une fois les clés écrites, le livre se verrouille sur votre chat.

**Carte LoreBase books** — les lorebooks chargés par ce chat, avec pour chacun le nombre d’entrées choisies, l’état des clés et vecteurs, et où il est verrouillé.

| Élément | Usage |
|---|---|
| **Use LoreBase** | Off : chaque entrée se déclenche par ses clés, comme d’habitude. Les sélections sont conservées. |
| **Choose entries** | Écran de sélection : livre, filtres et recherche, catégories, **sections épinglées**, liste des entrées avec pastilles d’état, éditeur de clés, plusieurs **sélections** par livre (renommables), verrou **sur ce chat** ou **sur ce personnage**. Détails : [Doc/lorebase-choose-entries.md](Doc/lorebase-choose-entries.md). |
| **Entries at once** | Entrées dont les clés sont écrites en parallèle (1–8). |
| **Generate keys / Generate vectors / Generate all** | Écrit ce qui manque. |
| **Delete all** | Supprime toutes les clés et vecteurs LoreBase et désactive LoreBase. Les clés éditées à la main sont perdues. |
| **Add a lorebook** | Ajoute un livre à ce chat ou à ce personnage. Les livres ajoutés au chat ne se chargent que dans ce chat, et seulement quand LoreBase est actif. |

**Carte LoreBase model :**

| Réglage | Usage |
|---|---|
| **Accuracy** | **Fast and Cheap [Jev]** (défaut) : Jev, un modèle de décision, note chaque entrée en moins d’une seconde pour une fraction du coût ; les entrées notées au-dessus de 0,25 partent entières, meilleures d’abord, dans le Lore budget. Au-delà de 100 entrées choisies, une recherche vectorielle trouve d’abord les 100 à soumettre à Jev. **High Accuracy** : le modèle LoreBase choisit les entrées lui-même, envoyées entières dans le Lore budget. Choisir une Accuracy règle aussi ses valeurs de Pick limit et Lore budget. |
| **Keys and picks / Keys** | Fournisseur et modèle LoreBase, qui écrit les clés de chaque entrée (et choisit en High Accuracy). Testé sur GPT-6 Luna. |
| **Pick limit** | Nombre maximum d’entrées choisies par réponse en High Accuracy (défaut 6). |
| **Lore budget** | Tokens maximum envoyés par réponse (défaut 4000). |
| **Jev** | Profil OpenRouter ou Custom de Jev. |
| **Jev API key** *(VectTauri)* | Voir [Clé API Jev](#clé-api-jev). |
| **Vectors** | Le modèle d’embedding, réglé sur la page Core. |

**Carte LoreBase tester :** ce que LoreBase a fait à chaque réponse de la session : entrées choisies et pourquoi (note de Jev, motif), ce qui a été envoyé, tokens comparés à ce que World Info seul aurait envoyé, entrées coupées par le budget. **Try a pick** simule un choix sur le chat ouvert sans envoyer de réponse. Conservé jusqu’au rechargement.

Dans le prompt, tout ce que LoreBase envoie est dans un bloc `<VectLorebook>`, chaque entrée dans une balise à son nom.

Si **Vector Storage → Enabled for World Info** de TauriTavern est actif, VectTauri propose de le couper : il enverrait sinon en entier les entrées confiées à LoreBase. Tant qu’il reste actif, LoreBase reste éteint.

Guide complet : [Doc/features/lorebase.md](Doc/features/lorebase.md).

### Entity-Lore

**But :** écrire tout seul une entrée de lorebook pour chaque **personnage nommé** récurrent, à partir de ce que StoryArc sait de lui. LoreBase l’envoie quand une réponse en a besoin. Nécessite **StoryArc mode** et **Use LoreBase**.

Une entrée contient cinq sections : **[Identity]**, **[Personality]**, **[Background]**, **[Key events]**, **[Relationships]** (600 mots et 15 événements clés au plus, dans la langue de l’histoire). L’état du moment (où il est, ce qu’il porte, son humeur) n’y figure jamais. Les entrées vont dans un livre propre au chat, `VectFox NPCs - <nom du chat>`, chargé par ce chat uniquement.

| Réglage | Défaut | Usage |
|---|---|---|
| **Use Entity-Lore** | Off | Active la fonction. |
| **Write at** | 10 événements | Un personnage nommé reçoit son entrée quand ce nombre d’événements le citent (3–50). |
| **Catch up every** | 30 événements | Après ce nombre d’événements supplémentaires, l’entrée est mise à jour avec les événements écrits depuis sa dernière écriture (10–100). |
| **Run now** | — | Écrit toutes les entrées dues maintenant, après confirmation du nombre. |

Le modèle LoreBase vérifie d’abord les nouveaux noms : « Mira » et « Capitaine Reyes » ont une entrée, « le garde » non. « Reyes » et « Capitaine Reyes » donnent une seule entrée. Un nom déjà présent dans un lorebook du chat est relié à cette entrée au lieu d’en créer une seconde. Vos modifications manuelles d’une entrée sont conservées. Détails : [Doc/features/entity-lore.md](Doc/features/entity-lore.md).

---

## Page RAG

**But :** contrôler le texte autour des événements injectés (l’emplacement se règle dans **Core → Injection**).

- **Context prompt** : texte placé avant les événements. Les macros (`{{user}}`, `{{char}}`) fonctionnent. Exemple : *The following may be relevant to your conversation with {{user}}.*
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
| **Regenerate links / Relink all** | Décide les liens des événements qui n’en ont pas (ou de tous). La couverture indique combien sont décidés. |
| **Events at once** | Événements décidés en parallèle (1–8, 3 à l’ouverture de la page). |
| **Block size** | Quelle part de l’histoire une question sur le passé lit (0,4–1,0). |
| **Max tokens** | Sortie maximale de chaque appel du modèle de liens, raisonnement compris (1 000–32 000). |
| **Link provider / Link model** | Le modèle qui écrit les liens, oriente les messages, choisit les fils et découpe les blocs. Prenez un modèle qui raisonne : un modèle trop faible relie trop lâchement. |
| **Debug** | Détail console de StoryArc (règle de route de chaque tour). |

Onglets de la page :

- **Main** : réglages ci-dessus.
- **LinkGraph** (*Story web*) : graphe interactif de tous les événements et de leurs liens. La recherche n’appelle aucun LLM. **Find links**, **Show all**, **Go back**, **Reload events**.
- **Entity** : noms de personnes, lieux et factions avec leur nombre d’événements. **Fusionner** les noms d’une même entité ou en **masquer** un ; rien de stocké n’est modifié. Entity-Lore part de ces comptes.

Les liens se modifient, s’exportent et s’importent aussi depuis le Database Browser.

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
| **Window size** | Messages par fenêtre d’extraction (défaut 2). |
| **Window overlap** | Chevauchement entre fenêtres, pour ne pas couper un événement à cheval. |
| **Windows at once** | Fenêtres extraites en parallèle (1–8). 1 : le plus sûr (offre gratuite, GPU local). 5–8 : le plus rapide (fournisseur cloud payant), au risque de limites de débit. |
| **Start from message / End at message** | Plage à lire. `1` lit depuis le début ; vide lit jusqu’à la fin. |
| **Read windows already read again** | Relit chaque fenêtre de la plage, en **remplaçant** ses événements (et leurs liens StoryArc). Pour corriger une partie lue avec un mauvais modèle ou un panneau d’état pris pour du récit. |
| **Text cleaning / Patterns** | Nettoyage du texte avant lecture. |

**Vectorize** lance la lecture, **Resume** reprend ce qui n’a pas encore été lu, **Stop** arrête en gardant ce qui est fait. Avant une relecture, une confirmation (ouverte sur *Cancel*) indique les messages lus, le nombre de fenêtres (un appel EventBase chacune), les événements actuels et les modèles, avec un prix quand il est connu (modèle OpenRouter choisi à la main).

La vectorisation est conçue pour aller au bout : requêtes doublées si elles se bloquent, embedding fractionné, pipeline extraction/insertion, et un cache d’empreintes qui permet de reprendre une lecture interrompue là où elle s’est arrêtée.

---

## Database Browser

Ouvert par **Action → Open browser** ou `/vf-browser`. **But :** voir et gérer tout ce qui est stocké.

**Liste des collections :**

- **Filtres** : par type, par verrou (*Active here*, *Active here only*, *A chat*, *A character*), en pause ou non, par nom ou ID.
- Sur chaque ligne : **pause** (une collection en pause sort des recherches), **Edit collection settings** (nom, **Active for this chat**, gestion des verrous chat et personnage, **Embedding model** utilisé pour la recherche), **Rename**, **Export as JSON**, **Export as PNG card**, **Compact collection** (Qdrant, collections EventBase et archives : retire les événements en double, sans appel LLM et sans retour arrière ; exportez avant), **Delete**.
- **Import a collection** : réimporte un export JSON ou PNG.
- **Resync registry** : reconstruit le registre des collections depuis le backend.
- Liens StoryArc : **Export links**, **Import links**, **Delete links**.

**Chunk Visualizer** (*Chunks* sur une collection) : tous les événements, avec recherche, filtre, tri et chargement limité (*Load at most*). Ouvrir un événement permet de modifier son texte (il est ré-embarqué à l’enregistrement) et ses champs (type, importance, personnages, objets, concepts, fils ouverts), de le **supprimer**, et de l’**épingler** (**Pin** / **Unpin**, voir [Core Facts](#core-facts)). Les liens StoryArc écrits entre-temps sont conservés.

**Recherche** : lance une requête sur plusieurs collections avec un filtre de mots-clés, un score minimum et un nombre de résultats par collection.

**Collections by size** : classe les collections par leur plus grosse entrée, pour repérer celles qui gonflent le prompt (*Refresh scan*).

**LoreBase** : pour chaque livre, ses clés et ses vecteurs avec **Export**, **Import** et **Delete**. **View chunks** ouvre les vecteurs ; **Edit entry** modifie l’entrée de lorebook d’origine puis réécrit ses vecteurs. Exportez vos clés une fois (chacune coûte un appel au modèle LoreBase) : **Import** les remet sans appel LLM. **LoreBase leftovers** liste les clés et vecteurs inutilisables ici (autre modèle d’embedding, livre disparu), à exporter ou supprimer.

⚠️ **Supprimez toujours les collections depuis le Database Browser**, jamais à la main dans Qdrant ou dans les réglages : sinon le registre et les métadonnées restent orphelins.

---

## Menu baguette et Reply Lore

Le menu baguette de TauriTavern (à côté de la zone de saisie) contient une ligne **VectFox** qui se déplie en :

- **Menu** : ouvre le panneau VectTauri ;
- **Last reply’s lore** : les entrées de lorebook présentes dans le prompt de la dernière réponse (Reply Lore), pour vérifier ce que l’IA avait sous les yeux.

---

## Slash commands

Six commandes permettent à une Quick Reply ou à un script de faire ce que font les boutons. `/help slash` les liste avec leurs arguments. Doc complète : [Doc/features/slash-commands.md](Doc/features/slash-commands.md).

| Commande | But |
|---|---|
| `/vf-search [return=…] [texte]` | Renvoie le texte qu’EventBase injecterait pour ce texte (même recherche qu’une réponse : collection en usage, re-rank, StoryArc et Agent Mode selon vos réglages). Rien n’est injecté ; le résultat part dans le *pipe*. Sans texte : cherche avec les derniers messages, autant que **Query depth**. |
| `/vf-status [return=…]` | État du chat (comme la page AutoSync). Seul : toast. `return=object` : JSON (`isVectFoxOn`, `state`, `collectionName`, `isAutoSyncOn`, `messageCount`, `readMessageCount`, `unreadMessageCount`, `failedWindowCount`). |
| `/vf-enable [return=…] [on\|off\|toggle]` | Allume ou éteint VectTauri (interrupteur général). Sans argument : indique l’état. |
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

**WorldInfo → LoreBase model → Accuracy « Fast and Cheap [Jev] » → Jev → Jev API key**, affiché sous TauriTavern uniquement.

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
| **Use Story State** | Construit et injecte la note. Off : la note stockée reste intacte. |
| **Lock the note** | Bloque les mises à jour automatiques en gardant le texte actuel. |
| **Update every N windows** | Fenêtres d’extraction entre deux mises à jour automatiques. |
| **Max note characters** | Longueur maximale ; la note est coupée en fin de ligne, jamais au milieu d’une phrase. |
| **Max update tokens** | Plafond d’un appel de mise à jour. |
| **Update now** | Met à jour tout de suite. |
| **Rebuild from whole chat** | Reconstruit la note depuis tout le chat. |
| **Clear note** | Efface la note. |

### Core Facts

**But :** des événements essentiels (un serment, une identité secrète, une règle du monde) **toujours injectés**, dans un bloc séparé, sans passer par le Top-K.

- Curseur **ChatHistory → EventBase retrieval → Core facts to inject** : nombre d’événements épinglés injectés ; `0` désactive le bloc.
- Dans **Database Browser → Chunk Visualizer**, ouvrez un événement puis **Pin** ou **Unpin**.
- Les épingles sont stockées dans `pinnedEventHashes`, dans les métadonnées de collection.

### Last retrieval

**But :** comprendre pourquoi l’IA s’est souvenue (ou pas) de quelque chose. Le bouton **Last retrieval** de ChatHistory affiche :

- la requête utilisée ;
- le backend et le mode de re-rank ;
- les événements injectés ;
- les événements écartés et la raison du rejet.

L’inspecteur est actif tant que `eventbase_inspector_enabled` n’est pas `false`.

---

## Règles d’activation des collections

Une collection n’est interrogée que si tous ces contrôles passent :

1. **Pas en pause** (bouton pause dans le Database Browser) ;
2. **Active for this chat** : verrouillée sur ce chat (ou sur son personnage).

Vectoriser un chat verrouille sa collection sur lui. Une collection créée depuis un fichier `.jsonl` n’est verrouillée sur aucun chat : activez-la dans chaque chat qui doit la lire. Si plusieurs collections sont verrouillées, **AutoSync → Collection in use here** choisit celle qu’EventBase lit et écrit.

---

## Anciennes collections

VectTauri conserve les collections créées par les anciennes versions :

- `vf_lorebook_...` : anciens lorebooks vectorisés par Semantic World Info ;
- `vf_character_...`, `vf_document_...` et types `url`, `wiki`, `youtube`, `file` : ancienne vectorisation ChunkBase.

Elles restent visibles dans le Database Browser et ne sont **pas supprimées automatiquement** au démarrage. Les collections actives sont :

- `vf_eventbase_...` : mémoire de chat ;
- `vf_archiveevent_...` : archives importées depuis un fichier ;
- `vf_lorebase_...` : vecteurs LoreBase.

---

## Limites actuelles

- **Qdrant Cloud** n’est pas activé : le WebView ne lit pas la clé enregistrée dans TauriTavern. Aucune clé n’est extraite du gestionnaire de secrets. Utilisez un Qdrant local.
- **LoreBase Fast and Cheap [Jev]** fonctionne sur un profil OpenRouter ou Custom. Sous TauriTavern, collez la clé dans **Jev API key** : la clé du profil reste cachée par l’hôte.
- **Embeddings OpenRouter / OpenAI-compatible (Custom, vLLM, ex. NanoGPT) avec Qdrant** fonctionnent après avoir collé la clé une fois dans la boîte correspondante (**Core → Embedding**, boîte OpenRouter ou vLLM). Il n’existe pas de boîte de clé « Custom » : la boîte vLLM écrit à la fois les emplacements `api_key_custom` et `api_key_vllm` de l’hôte. Seul `transformers` (et une clé OpenRouter absente) répond encore `501` sur `/get-embedding` et `/batch-embeddings`.
- Les clés enregistrées avant la prise en charge des copies locales doivent être recollées une fois dans VectTauri (l’hôte ne renvoie que leur version masquée).
- **Agent Mode, StoryArc, LoreBase et Entity-Lore** nécessitent Qdrant.
- Les **écritures de l’API publique** (modifier ou supprimer un événement) ne sont disponibles que sur Qdrant (`backend-unsupported` ailleurs).
- Les modes **OpenRouter** et **vLLM** manuels des listes de fournisseurs sont en voie de retrait au profit des profils de connexion.
- Aucun module Rust n’est fourni dans cette extension.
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

**Timeouts ou erreurs `500` pendant la vectorisation**
Décochez **Core → Embedding → Group embedding calls** et relancez : une requête par texte contourne un fournisseur instable. Laissez **Hedge slow calls** actif.

**La vectorisation d’un long chat est lente**
Augmentez **Windows at once** dans Vectorize Content, et mettez **Core → Embedding → Max calls** à `0` (ou plus haut) si votre fournisseur le permet. Qdrant local est plus rapide que Standard.

**« Unsupported value: 'temperature' » ou « Bad Request » à chaque appel**
Coupez **Send temperature**, activez **Use max_completion_tokens** si le modèle le demande, et essayez un autre **Reasoning effort** (Low ou Model default).

**Puis-je changer le tokenizer CJK ou le modèle d’embedding en cours de route ?**
Non. Choisissez-les avant la première vectorisation. Un changement impose de revectoriser la collection.

**Comment configurer NanoGPT ?**
Deux profils Custom dans TauriTavern : embedding sur `https://nano-gpt.com/api/v1/embeddings` (chemin complet) avec `Qwen/Qwen3-Embedding-8B`, modèle EventBase sur `https://nano-gpt.com/api/v1`. Activez « Enable paid models on API » dans votre compte NanoGPT. Collez la clé une fois dans la boîte vLLM de VectTauri pour les embeddings. Pour DeepSeek V4.1 Flash, **Reasoning effort** sur Low ou Model default.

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

### Documentation

| Fichier | Contenu |
|---|---|
| [Doc/features/slash-commands.md](Doc/features/slash-commands.md) | Toutes les slash commands, avec exemples. |
| [Doc/features/lorebase.md](Doc/features/lorebase.md) | LoreBase : fonctionnement, coûts, écran de sélection, clés. |
| [Doc/lorebase-choose-entries.md](Doc/lorebase-choose-entries.md) | Bien choisir ses entrées. |
| [Doc/features/entity-lore.md](Doc/features/entity-lore.md) | Entity-Lore : contenu, déclenchement, appels LLM. |
| [Doc/developers/public-api.md](Doc/developers/public-api.md) | API publique pour les extensions. |
| [Doc/getting-started/qdrant-local.md](Doc/getting-started/qdrant-local.md) | Installer Qdrant localement. |
| [Doc/technical/collection_helper.md](Doc/technical/collection_helper.md), [Doc/technical/dev_helper.md](Doc/technical/dev_helper.md) | Notes internes de développement. |

### Vérification

```bash
npm test
```

Lance ESLint, knip, la détection de doublons, les contrôles du graphe d’imports et la suite Vitest. Dernier résultat observé (29/11/2026) :

```text
278 fichiers de tests passés, 1 ignoré
4496 tests passés, 6 ignorés
```

Les contrôles `host-imports` et `profile-request-signal` sont ignorés sans checkout SillyTavern/TauriTavern voisin. Les tests `credential-safety` vérifient que seul `builtin-credentials.js` lit `/api/secrets/find`, que seuls les modules du shim (embeddings, Jev) envoient un en-tête `Authorization`, et qu’aucune clé n’est un réglage VectTauri.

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
| `bd59ca3` | Portage depuis `vectfox/alpha` (→ 3.6.280) : Entity-Lore, Chunk Visualizer, ordre des écritures EventBase, groupe `eventBase` de l’API publique. |
| `b7d742c` | Parité du shim intégré avec Similharity-Plugin-Dev `7927b32` : ordre des écritures, sécurité des requêtes, Qdrant. |
| `e4718f9` | Clés OpenAI-compatible, OpenRouter et Jev dans le shim intégré, copie locale des clés. |
| `a18b11e` | Menu **Reasoning effort** (Low et Model default ajoutés). |
| `f15bf3f` | Jev utilise la copie locale de la clé avant de demander l’hôte. |
| `012851d` | Champ **Jev API key** sous TauriTavern, refus de l’hôte mémorisé pour la session. |
| `5afbbfe` | Portage depuis `vectfox/alpha` jusqu’à `68a6d663` (3.6.295) : slash commands, Search memory on each reply, écritures LoreBase et Entity-Lore de l’API publique, High Accuracy. |
| *(ce commit)* | README réécrit : toutes les fonctionnalités, leur but et leur utilisation. |

---

## Crédits

- **KritBlade** — VectFox et Similharity, dont VectTauri reprend l’architecture et les fonctionnalités.
- **Coneja Chibi** — VectHare, projet initial.
- **Darkatse** — TauriTavern.
- **Lunarcade Digital / Samsli69** — adaptation VectTauri.

Licence GPLv3 : voir [LICENSE](LICENSE).
