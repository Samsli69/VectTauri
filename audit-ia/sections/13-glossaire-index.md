# 13. Glossaire et index

## 13.1 Glossaire

Les définitions ci-dessous sont formulées pour un lecteur non spécialiste. Lorsqu'un terme a un sens spécifique dans VectTauri, la définition le précise et renvoie à l'implémentation.

### A

**Agent Mode** — Mode optionnel de VectTauri dans lequel un LLM planificateur lit les derniers messages et produit 1 à 6 requêtes de recherche complémentaires, exécutées en parallèle de la recherche ordinaire. Il ajoute jusqu'à 5 événements. Ce n'est pas une boucle autonome : un seul appel de planification, puis des recherches. Qdrant requis, incompatible avec StoryArc (`src/features/eventbase/agentic-retrieval.js`).

**Agent tools (outils agent)** — Deux fonctions en lecture seule exposées à l'agent natif de TauriTavern : `search_memory` et `where_were_we`. Elles lisent le chat ouvert, ne font aucune écriture et n'effectuent aucune planification autonome (`src/features/agent-tools/agent-tools-core.js`).

**ANN (Approximate Nearest Neighbors)** — Recherche approximative des vecteurs les plus proches. Un index ANN accélère la recherche au prix d'un faible risque d'oublier un voisin exact. Qdrant et le stockage vectoriel de l'hôte utilisent leurs index natifs ; VectTauri ne règle pas leurs paramètres internes.

### B

**Backend vectoriel** — Composant qui stocke et interroge les vecteurs. Trois familles dans VectTauri : **Standard** (stockage Vectra de l'hôte), **Qdrant** (API REST directe) et le **shim Similharity** (contrat HTTP local reproduit dans le WebView).

**Banc LoreBase (LoreBase bench)** — Outil d'évaluation qui compare plusieurs stratégies de sélection de lore (Jev, High Accuracy, etc.) sur des scènes et des labels. Un juge LLM propose les labels, que l'utilisateur vérifie. Il mesure notamment précision, rappel et F2. C'est un outil d'évaluation, pas une fonction d'écriture (`src/features/lorebase/lorebase-bench-core.js`).

**BM25 / BM25+** — Famille d'algorithmes de classement lexical fondés sur la fréquence des termes, leur rareté (IDF) et la longueur du document. VectTauri implémente une variante BM25+ avec fréquence sous-linéaire, lissage IDF, bonus de couverture et, en option, boost de champs (`src/features/keyword-search/bm25-scorer.js`). BM25 retrouve les mots exacts ; il complète les embeddings.

### C

**Cache d'embeddings** — Mémoire LRU des vecteurs déjà calculés, indexée par fournisseur, modèle, dimension, point d'accès et empreinte du texte. Taille par défaut : 256 entrées. Elle réduit les appels et la latence (`src/features/vector-backend/embedding-cache.js`).

**Chunk** — Enregistrement stocké dans une collection vectorielle. Pour EventBase, un chunk porte généralement un événement et ses métadonnées ; pour LoreBase, il porte une entrée ou une partie d'entrée. Le chunk n'est pas nécessairement le texte complet de la scène d'origine.

**Collection** — Espace de stockage vectoriel nommé, avec une dimension, un modèle d'embedding associé, des métadonnées et des verrous. Une collection peut être propre à un chat, à un livre, ou partagée (`vecttauri_main`). Le code distingue collections de chat, archives et collections LoreBase.

**Compress older StoryArc events** — Option d'injection StoryArc (désactivée par défaut) : retire les détails de lieu et de date après 100 messages, la cause après 500 (sauf recherches de cause ou de chaîne), avec des exceptions (importance ≥ 8, fil, public, fenêtres invérifiables). Aucun événement stocké n'est réécrit. Voir section 8.7.

**Contexte (fenêtre de contexte)** — Nombre de tokens que le modèle de chat peut lire et produire. VectTauri répartit la place disponible entre l'historique et les blocs de mémoire (budgets de scène, profils automatiques, budgets partagé/adaptatif).

**Core Facts** — Événements épinglés, toujours injectés dans leur propre bloc, sans passer par le Top-K. Un événement `should_persist` d'importance ≥ 8 est épinglé automatiquement à l'écriture. Désactivé par défaut (`eventbase_core_facts_max = 0`). Voir `src/features/vecttauri/eventbase-core-facts.js`.

**Cosinus (similarité)** — Mesure de proximité entre deux vecteurs : produit scalaire divisé par le produit de leurs normes. Un score proche de 1 indique des vecteurs de même direction. Qdrant est configuré avec une distance cosinus (`src/features/vector-backend/builtin-qdrant.js:555`).

### D

**Déduplication** — Suppression des candidats jugés redondants : même identifiant, même contenu, ou événements similaires dans une même fenêtre de proximité. Les événements importants, privés, porteurs de fils ouverts ou de liens ne sont pas fusionnés sans précaution (`src/features/eventbase/eventbase-retrieval.js`, `memory-tiers.js`).

**Deuxième passe (Second look)** — Option de LoreBase High Accuracy : un second appel au modèle LoreBase pour examiner les entrées nommées par leurs clés dans les deux derniers messages et que le premier choix a laissées de côté. Jusqu'à 3 picks supplémentaires, s'ils tiennent dans le budget (`src/features/lorebase/lorebase-reply.js`).

### E

**Embedding** — Vecteur de nombres réels représentant le sens d'un texte. Le modèle d'embedding est distinct du modèle de langage. Un changement de modèle ou de dimension rend les anciens vecteurs incomparables ; il faut revectoriser.

**Entity-Lore** — Fonction qui écrit et met à jour automatiquement une fiche de lorebook pour les personnages nommés récurrents, à partir des événements, dans la langue de l'histoire. Les noms sont d'abord vérifiés par le modèle LoreBase ; un personnage masqué dans StoryArc est ignoré. Nécessite StoryArc, LoreBase et donc Qdrant par ricochet. Désactivé par défaut.

**Exact Quotes (citations exactes)** — Dernier recours de la réponse : si un mot ou une expression du message n'apparaît ni dans la mémoire ni dans les messages encore visibles, le code cherche les mêmes mots dans les anciens messages et en cite jusqu'à deux ; si les mots exacts manquent, *Quote similar wording* peut comparer jusqu'à 30 expressions par embedding. Désactivé par `eventbase_quote_similarity = 0` pour la partie sémantique. Voir section 6.13.

**Événement (EventBase)** — Unité de mémoire structurée extraite d'une fenêtre du chat : type, importance, résumé, date, cause, conséquence, personnages, lieux, objets, concepts, mots-clés, fils, etc. Le schéma courant est le 1.7 (`src/features/eventbase/eventbase-schema.js`).

**Extraction** — Transformation d'une fenêtre de messages en événements structurés par un LLM, suivie de normalisation, validation, vectorisation et stockage. L'extraction est **consciente de la mémoire** quand elle voit en plus des événements déjà stockés pour éviter les doublons et créer des liens `updates`.

### F

**Fenêtre (window)** — Groupe de messages traité par un appel d'extraction. Taille par défaut : 2 messages. Un chevauchement limite les pertes aux frontières. L'auto-sync utilise une fenêtre d'un tour (deux messages) par défaut, réglable par `eventbase_autosync_window_turns`.

**Fusion hybride** — Combinaison d'une liste de résultats vectoriels et d'une liste de résultats lexicaux. VectTauri utilise RRF par défaut, et propose une fusion pondérée sur le chemin Standard. Sur Qdrant, la fusion RRF est native.

### G

**Ghosting** — Retrait, du seul prompt envoyé, des messages anciens qu'EventBase a déjà lus. Le fichier de chat n'est jamais modifié ; l'effet est recalculé à chaque tour. Nécessite Summarizer Injection et respecte les messages nécessaires à World Info et aux sources déclarées. Désactivé par défaut.

### H

**High Accuracy** — Mode de LoreBase où le modèle LoreBase choisit directement les entrées en lisant la scène, les titres, clés, descriptions et personnages présents, sans recherche vectorielle préalable. Un appel par réponse (deux avec Second look). À distinguer de **Fast and Cheap [Jev]** et **Accurate and Fast [Jev]**.

### I

**IDF (Inverse Document Frequency)** — Mesure de la rareté d'un terme dans un corpus : plus un terme est rare, plus il discrimine. BM25 utilise l'IDF. VectTauri peut calculer l'IDF sur les seuls candidats ou sur tout le corpus ; sur Qdrant, l'index sparse l'applique nativement.

**Injection** — Insertion d'un bloc de mémoire dans le prompt envoyé au modèle de chat. Les blocs ont des balises dédiées et sont placés à une position et une profondeur configurables (avant, après le prompt principal ou dans le chat). Ne pas confondre avec la **mise à jour** d'une entrée de lorebook.

### J

**Jev** — Modèle de décision externe utilisé par LoreBase : on lui pose des questions fermées sur l'utilité de chaque entrée, il renvoie une chance de « oui ». Les entrées au-dessus de 0,25 sont retenues, puis le budget de lore tranche. Ce n'est pas un modèle génératif généraliste et il ne rédige pas les entrées (`src/features/lorebase/lorebase-jev-core.js`). **Jev** est aussi le nom d'une route `/systemone` du transport.

### L

**LLM (Large Language Model)** — Modèle de langage capable de lire et produire du texte. Dans VectTauri, il sert à extraire, résumer, router, choisir, rédiger ou juger. Il est appelé par API ou via un serveur local ; aucun poids de LLM n'est fourni par l'extension.

**LLM-as-a-judge** — Motif d'évaluation où un LLM juge les sorties d'un autre modèle ou d'un réglage. Utilisé dans le banc LoreBase pour proposer des labels `needed` et une justification (`src/features/lorebase/lorebase-bench-judge-core.js`), pas pour décider de ce qui est injecté en production.

**LoreBase** — Fonction qui laisse un modèle (Jev, modèle LoreBase, ou combinaison) choisir les entrées de lorebook utiles à la prochaine réponse, au lieu de s'en remettre aux seuls mots-clés. Les entrées retenues sont livrées via le scan World Info de l'hôte. Nécessite Qdrant et un modèle d'embedding. Désactivé par défaut.

**Living Lore** — Fonction qui tient à jour les entrées de lorebook en fonction des nouveaux événements, pour le chat courant uniquement. Les modifications sont des éditions ciblées `find`/`replace`, stockées dans l'état du chat et appliquées à la copie du scan ; le lorebook d'origine n'est pas modifié. Jev peut décider si une entrée doit changer, puis vérifier les modifications. Nécessite Qdrant. Désactivé par défaut.

### M

**Memory budget (bytes)** — Carte du gestionnaire de contexte qui montre, pour la dernière réponse, les octets UTF-8 réels de chaque bloc mémoire contre leur cap/cible, la source du budget, les blocs écartés et les minima protégés ; les chiffres précèdent la compression du lore. Voir section 6.7.

**MCD / MLD** — Modèle Conceptuel de Données et Modèle Logique de Données, notations Merise. Dans ce rapport, ils reconstituent le domaine de données de VectTauri, dont le stockage réel est hétérogène (JSON de réglages, collections, événements, entrées de lorebook, points vectoriels). Voir section 10.

**Mémoire consciente (memory-aware extraction)** — Extraction à laquelle on fournit les événements stockés proches de la fenêtre (récents et similaires) pour qu'elle puisse sauter les doublons (`known`) et lier les mises à jour (`updates`). Option désactivée par défaut.

**Mémoire récente (Summarizer Injection)** — Bloc qui injecte les N derniers événements, sans recherche sémantique, pour garder le fil récent. Ce n'est pas un résumé produit par un LLM.

**Merge de noms** — Fusion, dans StoryArc, de plusieurs noms désignant la même entité. Les suggestions automatiques sont calculées par un rapprochement déterministe de parties de noms (par exemple « Chisa » et « Chisa Yukizome »), **sans LLM** ; l'utilisateur décide.

### N

**nDCG@K** — *Normalized Discounted Cumulative Gain* : mesure de qualité d'un classement qui récompense les résultats pertinents en haut de liste. Utilisée par Recall Lab.

### P

**Pick (LoreBase)** — Entrée de lorebook retenue pour une réponse par LoreBase, avec son score ou sa raison. Un pick n'est pas forcément envoyé en entier : le budget de lore peut le couper (en High Accuracy, on saute l'entrée trop grande ; en Jev, le remplissage s'arrête à la première qui ne tient pas). Voir **Second look**.

**Preview memory before replies** — Option (désactivée par défaut) qui suspend la génération après la recherche et affiche les blocs préparés (EventBase, récapitulatif, Core Facts, State, LoreBase, citations) avant de laisser continuer. Les appels ont déjà eu lieu ; l'hôte peut encore modifier le prompt au traitement World Info. Voir section 6.3.

**Profil de contexte automatique** — Choix, pour chaque réponse, d'un profil de plafonds (8k à 1M) dérivé de la limite d'entrée de l'hôte. Les cibles s'appliquent à la réponse sans modifier les réglages enregistrés. Activé par défaut.

**Profil mémoire** — Réglages de récupération (top-K, importance minimale, options de rappel) appliqués pour un personnage ou un livre donné. Les profils ne modifient pas l'extraction ni le modèle (`src/shared/memory-profiles.js`).

**Prompt** — Texte envoyé au modèle : instructions, messages, blocs de mémoire, format de réponse attendu. Un prompt n'est pas une mémoire : il est recalculé à chaque appel.

### Q

**Query Tester** — Outil de la page Action qui exécute la vraie recherche EventBase en dry-run (Agent Mode/StoryArc compris), affiche le bloc et les citations qui seraient préparés, sans injecter dans le prompt. Il n'applique ni profil mémoire, ni budget de scène, ni finalize et peut envoyer des embeddings ou des appels LLM ; « Nothing is sent » est donc trompeur. Voir section 9.3.3.

**Qdrant** — Base de données vectorielle open source utilisée comme backend A3. Elle stocke les vecteurs denses, les vecteurs sparse BM25, les métadonnées et les filtres. L'extension peut s'y connecter directement en REST. Qdrant Cloud est supporté avec une clé stockée hors des réglages ordinaires. Fonctions qui l'exigent : Agent Mode, StoryArc, LoreBase, Entity-Lore (par ricochet) et Living Lore ; Standard conserve un rappel lexical limité aux candidats ANN.

### R

**RAG (Retrieval-Augmented Generation)** — Technique consistant à récupérer des informations pertinentes avant de générer une réponse, puis à les fournir au modèle dans le prompt. VectTauri applique ce principe à des événements de jeu de rôle extraits de la conversation.

**Recall Lab** — Banc d'essai local qui évalue la récupération EventBase sur des questions et des identifiants d'événements attendus. Il calcule Recall@K, recallAll, MRR, nDCG@K, contamination, fausse supersession et taille du bloc. Il n'appelle pas de LLM d'extraction et n'écrit rien ; les embeddings de requête peuvent être facturés.

**Recall@K** — Proportion des événements attendus qui figurent dans les K premiers événements injectés. Mesure la couverture du haut de classement.

**Reçu mémoire** — Ligne « N souvenirs utilisés » sous la dernière réponse texte ; un clic ouvre Last retrieval sur la trace correspondante. Il vit uniquement dans le DOM (perdu au rechargement, au changement de chat ou au swipe) et n'apparaît pas sous une image/média. Voir section 9.4.5.

**Référence de source** — Dans ce rapport, notation `chemin/fichier.js:ligne` désignant l'endroit du code qui étaye une affirmation. Elle rend l'audit vérifiable.

**Re-rank (reclassement)** — Réordonnancement des candidats d'une première recherche. Dans VectTauri, le re-rank ordinaire est une formule pondérée (similarité, importance, persistance, récence), pas un modèle neural. Un re-rank natif Qdrant optionnel existe ; il n'est pas équivalent au re-rank JS.

**Régressions / supersession** — Un événement `updates` remplace un événement antérieur. Au rappel, l'ancien est marqué `superseded_by` et le remplaçant est tiré à côté. L'historique n'est pas effacé ; la relation est lisible.

**RRF (Reciprocal Rank Fusion)** — Méthode de fusion de listes classées : chaque document reçoit la somme des inverses de ses rangs, pondérée par une constante `k`. VectTauri utilise RRF pour combiner dense et sparse. La constante locale vaut 60 ; dans le transport intégré, la requête RRF native de Qdrant utilise sa propre constante (2 selon le commentaire du code). La voie plugin transmet en revanche `rrfK` et laisse le serveur décider.

### S

**Same fact / Possible changes to canon** — Sous-outils locaux du gestionnaire de contexte qui comparent des affirmations simples en français et en anglais (vie/mort, mariage, capitale, résidence, propriété, etc.) et signalent des évolutions possibles. Aucun LLM ; à vérifier avec la chronologie. Voir section 9.3.4.

**Schéma d'événement** — Ensemble des champs et de leurs règles. Version courante : 1.7. Le type d'événement appartient à un vocabulaire contrôlé ; l'importance est bornée 1–10 ; les champs optionnels dépendent des options d'extraction.

**Similharity (shim intégré)** — Contrat HTTP `/api/plugins/similharity/*` implémenté dans le WebView de TauriTavern, pour que VectTauri fonctionne sans plugin serveur séparé. Il couvre les vecteurs Standard, Qdrant, les embeddings, les décisions Jev et la version 4.0.x du contrat.

**Sparse vector** — Vecteur creux représentant les termes d'un texte et leurs poids (BM25). Sur Qdrant, il est stocké sous le nom `text_sparse` et permet une recherche lexicale native sur toute la collection, au lieu de la limiter aux candidats vectoriels.

**Standard (backend)** — Backend vectoriel historique : stockage Vectra de l'hôte, interrogé via `/api/vector/*` et le shim. Le défaut actuel est Qdrant (`src/index.js:155`). Les chemins de recherche associés sont A1 (BM25 sur candidats) et A2 (hybride côté client).

**StoryArc** — Fonction de continuité narrative : relie les événements par des liens de cause, de suite ou de fil, route les questions sur le passé vers une recherche chronologique, et propose une carte (LinkGraph) et des entités. Le **mode** StoryArc ajoute un routeur LLM à la pré-recherche ; pour les questions sur le passé, un bloc chronologique remplace la recherche ordinaire, sinon la recherche ordinaire est conservée. L'onglet StoryArc permet de visualiser et de gérer liens et entités. Nécessite Qdrant.

**Story State** — Note courte, écrite par LLM, décrivant la situation présente (lieu, temps, présence, objectifs, fils ouverts), injectée à chaque réponse et mise à jour après les runs d'extraction. Ce n'est pas un résumé des événements passés, et ce n'est pas une fiche de personnage. Désactivée par défaut.

**Summarizer Injection** — Bloc qui injecte les N derniers événements, dans l'ordre chronologique, sans recherche. Malgré son nom, ce n'est pas un résumé généré par LLM.

### T

**Try-it preset** — Carte de la page Core qui active un ensemble prédéfini de commutateurs de mémoire (EventBase, Summarizer, Ghosting, StoryArc, LoreBase, Entity-Lore, auto-sync du chat, etc.) avec aperçu et Undo jusqu'au rechargement. Elle ne touche ni au backend, ni aux profils, ni aux clés, ni aux modèles. Voir section 9.1.4.

**Température** — Paramètre de génération contrôlant le degré d'aléa. L'extraction utilise 0,2 par défaut, et le paramètre n'est envoyé que si le fournisseur le supporte (« Send temperature »).

**Timeout / Retrieval timeout** — Durée maximale accordée à une étape. Le Retrieval timeout (15 s par défaut) borne la recherche et les lectures avant réponse ; au-delà, la réponse part sans le bloc concerné. Les timeouts de planner et de recherche Agent Mode s'ajoutent à ce budget.

**Token** — Unité de texte traitée par un LLM. Les budgets de VectTauri sont souvent comptés en octets UTF-8 (environ 3 octets par token dans les textes latins, davantage en CJK), avec une estimation explicite. Le tokenizer réel dépend du modèle.

**Top-K** — Nombre de résultats demandés à une recherche (10 événements par défaut pour EventBase). Le Top-K n'est pas le nombre de candidats examinés : les recherches hybrides sur-échantillonnent, puis coupent.

### V

**Vecteur** — Liste ordonnée de nombres représentant un texte ou un objet. VectTauri manipule des vecteurs denses (embeddings) et, sur Qdrant, des vecteurs sparse (termes BM25).

**Vector dimension** — Nombre de composantes d'un vecteur. Une collection Qdrant a une dimension fixe ; un embedding d'une autre dimension ne peut pas y être inséré ou comparé. Le code produit un message explicite en cas d'incompatibilité.

**Verrou de collection** — Attachement d'une collection à un chat ou à un personnage. Seules les collections verrouillées/actives sont lues par la réponse. Verrouiller une collection ne modifie pas ses données ; cela change quelles recherches la voient.

### W

**Where were we?** — Entrée du menu baguette qui affiche les 10 derniers événements mémorisés de la branche, les fils ouverts (12 au plus) et, si elle est active, la note Story State. Aucun appel modèle ni embedding, aucune écriture. Chaque ligne d'événement ouvre sa source. Voir section 8.9.

### Z

**Zone de preuve** — Dans ce rapport, ensemble des fichiers, lignes, tests et commandes qui permettent de reproduire une affirmation. Les affirmations « non vérifiées » sont explicitement signalées.

---

## 13.2 Index des fonctionnalités

| Fonctionnalité | Rôle en une phrase | Section du rapport |
|---|---|---|
| EventBase — extraction | Transformer le chat en événements structurés | 5 |
| Auto-sync | Maintenir la collection à jour | 5 |
| Mémoire consciente | Voir les événements proches pour éviter doublons et lier les mises à jour | 5 |
| Story State | Synthèse de la situation présente | 6.15, 2.8, 4.6, 5.5, 9.3 |
| EventBase — récupération | Retrouver les événements pertinents | 6 |
| Re-rank EventBase | Ordonner par similarité, importance, persistance, récence | 2, 6 |
| Agent Mode | Planifier des requêtes de recherche complémentaires | 6.9, 2.9, 4.8, 7.3 |
| Summarizer Injection | Injecter les derniers événements sans recherche | 6 |
| Ghosting | Retirer du prompt les messages déjà lus | 6 |
| Core Facts | Injecter des souvenirs épinglés | 6 |
| Last retrieval | Expliquer ce qui a été injecté ou écarté | 6, 9 |
| Embeddings | Convertir textes et requêtes en vecteurs | 7 |
| Backend Standard / Qdrant | Stocker et interroger les vecteurs | 7 |
| BM25, hybride, RRF | Recherche lexicale et fusion | 7 |
| Couche LLM | Appels, JSON, files, délais, erreurs, coûts | 7 |
| Recall Lab | Mesurer la récupération | 9 |
| LoreBase | Choisir les entrées de lorebook utiles | 8 |
| Jev | Noter l'utilité d'une entrée | 8 |
| Entity-Lore | Écrire les fiches de personnages | 8 |
| Living Lore | Mettre à jour les entrées selon l'histoire | 8 |
| StoryArc | Relier les événements et router les questions passées | 8 |
| Reply Lore | Montrer le lore de la dernière réponse | 8 |
| Nettoyage de texte | Retirer les artefacts de raisonnement avant traitement | 8 |
| Diagnostics / RP review | Comprendre, comparer et vérifier la mémoire | 9 |
| Try-it preset | Activer un essai de mémoire en un clic, avec aperçu et Undo | 9.1.4 |
| Preview memory before replies | Voir les blocs préparés avant de laisser générer | 6.3, 9.1.4 |
| Compress older StoryArc events | Alléger les vieux événements narratifs à l'injection | 8.7, 9.1.4 |
| Where were we? | Relire la situation mémorisée sans appel modèle | 8.9, 9.4.5 |
| Reçu mémoire | Afficher le nombre de souvenirs utilisés | 6.16, 9.4.5 |
| Exact Quotes et Quote similar wording | Retrouver les mots exacts ou proches dans les vieux messages | 6.13 |
| Query Tester | Simuler la recherche EventBase | 9.3.3 |
| Same fact / Possible changes to canon | Comparer le canon et signaler les évolutions | 9.3.4 |
| Memory budget (bytes) | Lire les octets réels par bloc | 6.7, 9.3.4 |
| MCD / MLD | Reconstituer les données du domaine | 10 |
| Slash commands | Piloter VectTauri depuis des scripts | 9 |
| API publique | Lire/écrire les données pour d'autres extensions | 9 |
| Outils agent | Exposer la mémoire à l'agent natif | 9 |
| Database Browser | Inspecter, éditer, supprimer, exporter/importer | 9 |
| Sécurité et confidentialité | Protéger clés, données et entrées | 9 |
| Modèle de données | Relations entre collections, événements, entités, lore | 10 |
| Synthèse et recommandations | Forces, risques, priorités d'amélioration | 11 |
| Vérification | Matrice des preuves et limites | 12 |

## 13.3 Index des sources principales

| Sujet | Fichiers à lire en premier |
|---|---|
| Point d'entrée et cycle de vie | `src/index.js`, `src/app/network-startup.js` |
| Récupération avant réponse | `src/features/eventbase/eventbase-reply.js`, `eventbase-workflow.js`, `eventbase-retrieval.js` |
| Extraction | `src/features/eventbase/eventbase-extractor.js`, `eventbase-schema.js`, `prompts-i18n.js`, `eventbase-memory-neighbors.js` |
| Embeddings | `src/features/embedding/providers.js`, `query-embedding.js`, `search-pieces.js` |
| Backends vectoriels | `src/features/vector-backend/qdrant.js`, `builtin-qdrant.js`, `standard.js`, `hybrid-search.js`, `embedding-cache.js` |
| BM25 / CJK | `src/features/keyword-search/bm25-scorer.js`, `query-keyword-extractor.js`, `language-modes.js` |
| Couche LLM | `src/features/llm-provider/llm-provider-call.js`, `model-call-queue.js`, `llm-call-report.js`, `model-spending.js` |
| Agent Mode / StoryArc | `src/features/eventbase/agentic-retrieval.js`, `story-arc-core.js`, `story-arc-links.js`, `story-arc-retrieval.js` |
| Story State / Core Facts | `src/features/vecttauri/story-state.js`, `story-state-prompts.js`, `eventbase-core-facts.js` |
| LoreBase | `src/features/lorebase/lorebase-reply.js`, `lorebase-jev-core.js`, `lorebase-keys.js`, `lorebase-delivery.js` |
| Entity-Lore | `src/features/entity-lore/entity-lore.js`, `entity-lore-prompts.js`, `entity-lore-core.js` |
| Living Lore | `src/features/living-lore/living-lore.js`, `living-lore-prompts.js`, `living-lore-jev-core.js` |
| StoryArc | `src/features/eventbase/story-arc-*.js` |
| Évaluation | `src/features/recall-lab/`, `src/features/lorebase/lorebase-bench-*.js`, `src/shared/lab-report.js` |
| Diagnostics / revue | `src/features/diagnostics/`, `src/shared/context-report.js`, `src/shared/memory-preview.js`, `src/features/settings-panel/try-it-preset-core.js` |
| API publique et outils agent | `src/features/public-api/`, `src/features/agent-tools/` |
| Tests | `tests/` (412 fichiers), `audit-ia/evidence/npm-test.log`, `audit-ia/evidence/npm-test-coverage.log` |

> **Note de méthode.** Ce glossaire privilégie les définitions utiles à la compréhension de VectTauri. Pour les notions générales (RAG, BM25, RRF, nDCG), il existe une littérature abondante ; les définitions données ici sont volontairement opérationnelles et rattachées à l'implémentation auditée.
