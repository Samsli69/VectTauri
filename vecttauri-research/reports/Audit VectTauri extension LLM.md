# VectTauri audite en profondeur, bugs et coûts prouvés

**Rapport final d'audit complet — VectTauri, extension de mémoire longue RP pour TauriTavern**

- **Date :** 12 décembre 2026.
- **Dépôt audité :** `Samsli69/VectTauri`, branche `main`, commit `59a0030d` (« Merge branch 'port/vectfox-dev-4.1.27' »).
- **Version du manifeste :** `2.0.0`.
- **Auteur du manifeste :** Lunarcade Digital (crédit conservé de la lignée — voir §6.12).
- **Page d'accueil du manifeste :** `https://github.com/Samsli69/VectTauri` ; `homePage` héritée pointant encore vers KritBlade/VectFox.
- **Périmètre :** extension publiée de ce dépôt uniquement. Ni VectFox amont ni VectTauri préexistant de lunarcadedigital ne sont audités en exécution ; ils servent à établir la provenance.
- **Méthode :** dix notes d'audit parallèles (01 à 10), lectures de code avec preuves `fichier:ligne`, exécution réelle des tests et des gates (§5), recherche web sourcée pour les concurrents (§9) et pour les papiers (§10).
- **Notes brutes :** `vecttauri-research/research_notes/Audit VectTauri extension LLM/`, fichiers `01` à `10`, plus le cahier des charges `00`.
- **Avertissement de transcription :** les notes 01, 02, 03 et 10 ont été transcrites par le coordinateur à partir des résumés d'agents explorateurs en lecture seule. Les notes 01 et 02 sont des condensés fidèles. Elles sont traitées ici comme source valide. Le rapport ne prétend pas qu'elles sont exhaustives au mot près.
- **Aucun code source n'a été modifié** pour produire ce rapport.

> **Verdict en une phrase.** VectTauri est un système de mémoire structurellement sain et remarquablement testé (4 733 tests verts, 0 échec), mais algorithmiquement non calibré : ses scores de « similarité » ne veulent pas toujours dire ce qu'ils affichent, et
> son coût LLM est dominé par un template ré-envoyé à chaque fenêtre de deux messages.

## 1. Résumé exécutif

### 1.1 Verdict global

**VectTauri fonctionne, et il fonctionne proprement là où la plupart des extensions de ce type échouent : annulation, budgets de temps, réutilisation au swipe, jalons de tests, discipline d'imports.**

Les 4 733 tests unitaires passent sans un seul échec (§5). Le lint, knip, dependency-cruiser et les exports nommés sont verts. La couverture hors vendor atteint 82,27 % de lignes. Les modules purs dits « core » sont couverts à 97-100 %.

**Mais trois défauts de sémantique faussent le cœur du produit :**

1. le « cosinus » du rerank natif Qdrant est en réalité un score RRF, donc les poids affichés ne signifient pas ce qu'ils prétendent (§4, finding 01-1) ;
2. le BM25 client détruit sa propre fréquence de termes à l'indexation, donc sa saturation TF est quasi inopérante (§4, finding 01-2) ;
3. en mode jieba/tiny, la tokenisation de requête A1/A2 ne ressemble pas à la tokenisation d'index (§7.2).

**Et un défaut de coût domine tous les autres :** le prompt d'extraction EventBase mesure environ 3 500 tokens et il est ré-envoyé en entier à chaque fenêtre de deux messages. Sur 100 messages, cela fait environ 175 000 tokens d'entrée de template seul, avant
le moindre contenu (§8).

> **Encadré — Verdict de la section 1.** Produit utilisable et bien entretenu sur la mécanique, produit non calibré sur la qualité de rappel, produit coûteux par construction sur l'extraction. Les correctifs prioritaires sont connus, bornés et testables.

### 1.2 Les cinq forces

**Force 1 — Une mécanique d'exécution exemplaire.** Les exécutions minutées (`src/shared/timed-run.js`) propagent strictement les signaux d'abort, gardent chaque publication derrière `run.isCurrent()`, et dégradent proprement : un tour qui dépasse son budget
se fait sans mémoire plutôt que de bloquer la génération. L'intercepteur de génération vide systématiquement les blocs avant tout retour anticipé (`src/index.js:501-503`). Aucune fuite de mémoire d'un tour à l'autre n'a été trouvée.

**Force 2 — Une culture de tests rare dans cet écosystème.** 306 fichiers de tests passent, 1 est sauté pour raison d'environnement, 4 733 tests passent, 0 échoue, sur deux runs identiques (§5). Les migrations de réglages sont couvertes à 100 % de lignes. Les
modules `-core.js` sont quasi exhaustifs. Le bruit de secours testé (fallbacks Qdrant) est assumé dans les logs.

**Force 3 — Des garde-fous de coût déjà en place, parfois excellents.** Cache d'embeddings exact SHA-256 avec LRU 256 et vol partagé (`embedding-cache.js`), fenêtre-record anti-doublon d'extraction, réutilisation de recherche au swipe (TTL 5 minutes),
pré-filtrage Jev au-delà de 100 entrées, coupe StoryArc par règle fixe sur tour ordinaire (zéro LLM), estimations de coût affichées avant les passes payantes de liens.

**Force 4 — Une hygiène de secrets supérieure à la moyenne.** Aucun champ `*_api_key` dans les valeurs par défaut (testé). Migration one-shot qui draine les clés legacy. Erreurs amont expurgées par `readErrorBody`. `redirect: 'error'` sur les envois builtin,
qui coupe la fuite de clé par redirection. Aucune télémétrie, aucun analytics, aucun `localStorage` trouvé (§4, S1-S15).

**Force 5 — Une architecture en trois voies explicite et traçable.** Standard+BM25 (A1), Standard+Hybrid (A2), Qdrant natif (A3) : chaque voie a un univers de candidats, une fusion et un score transmis documentés. Le mode « compare » JS contre natif mesure
l'écart entre implémentations (overlap et Spearman), et Last retrieval explique l'injecté et l'écarté. Peu d'extensions concurrentes offrent cette transparence (§3, §9).

### 1.3 Les cinq faiblesses majeures

**Faiblesse 1 — Des scores qui ne veulent pas dire leur nom.** Rerank natif : le terme « cosinus » vaut un score RRF multiplié par 1 (§4, 01-1). Standard sans plugin : la coercition du poids cosinus est calculée puis ignorée (§4, 01-5). A2 hybride : un « RRF »
re-trié par un score synthétique maison (§4, 01-8 ; §7.5). Scores incomparables entre voies dans les déduplications (§4, 01-9).

**Faiblesse 2 — Un BM25 client structurellement dégradé.** Tokenisation d'index dédupliquée : TF vaut presque toujours 1 (§4, 01-2). IDF avec plancher 0,5 qui écrase les termes fréquents (§7.3). Corpus-IDF tronqué silencieusement à 10 000 chunks (§4, 01-4).
Normalisation par le maximum du lot : instable d'une requête à l'autre (§7.3).

**Faiblesse 3 — Aucun budget global d'injection.** Ni EventBase, ni Core Facts, ni StoryArc n'ont de plafond en caractères ou en tokens (§4, 01-7). Le commentaire du code l'assume : « No hard character budget » (`src/shared/eventbase-injection-core.js:7-8`).
Sur un contexte déjà long, le dépassement est silencieux, côté hôte.

**Faiblesse 4 — Le coût template de l'extraction.** Environ 3 500 tokens fixes ré-envoyés par fenêtre de deux messages (§8, B1/R3). Aucun `cache_control` explicite dans `src/`. L'usage renvoyé par le fournisseur est jeté par l'appelant : le coût est invisible
dans l'interface interne (sauf événement externe).

**Faiblesse 5 — Des angles morts d'exécution réelle.** Aucune exécution bout-en-bout dans TauriTavern n'a jamais été faite (§5, §13). Deux gates de `npm test` sortent en SKIP silencieux sous Linux (§5). Le glue UI (`settings-panel.js`) est couvert à 0 %. Le
repli fetch natif Tauri avec clé Qdrant n'est pas prouvé (§6, point 5 PARTIEL).

### 1.4 Le coût LLM en une phrase chiffrée

**Sur 100 messages en auto-sync par défaut, l'extraction seule coûte 50 appels et environ 200 000 à 240 000 tokens d'entrée, dont environ 175 000 de template fixe ; par réponse, le cumul maximal observé atteint 5 appels payants et 15 000 à 35 000 tokens
d'entrée hors prompt principal (§8).**

### 1.5 Le top 5 des actions

| Rang | Action | Pourquoi maintenant | Section |
|---|---|---|---|
| 1 | Corriger l'échelle du rerank natif ($score RRF ≠ cosinus) | Défaut de sémantique P2 confirmé, actif par défaut | §4 (01-1), §7.6 |
| 2 | Restaurer la vraie TF du BM25 client (`dedupe:false` à l'index) | Défaut P2 confirmé, impacte A1 défaut et A2 | §4 (01-2), §7.3 |
| 3 | Brancher un ledger interne des appels LLM + journaliser `usage` extraction | Prérequis de toute réduction de coût mesurable | §8 (R4, B12) |
| 4 | Étendre la réutilisation swipe au pick LoreBase | ROI maximal, effort S, risque quasi nul | §8 (R1) |
| 5 | Fenêtres d'extraction adaptatives par budget de tokens | Plus gros gisement : −60 à −75 % d'appels d'extraction | §8 (R3) |

## 2. Glossaire en langage clair

Ce glossaire explique chaque terme en langage courant, en deux ou trois phrases, pour un lecteur non spécialiste. Le détail technique, les formules et les preuves sont dans les sections indiquées. Les noms de modules sont donnés tels qu'ils existent dans le
code.

### EventBase

C'est la mémoire principale de VectTauri. Un petit modèle de langage lit la conversation par petites fenêtres et en extrait zéro, un ou plusieurs événements structurés : ce qui s'est passé, qui était là, où, avec quoi, pourquoi, et si le fait doit persévérer.
Chaque événement devient une fiche vectorielle retrouvable ensuite, et le système réinjecte les fiches pertinentes dans le prompt de la réponse suivante. Voir §3.2 et §3.5.

### BM25

C'est un score de recherche par mots. Il compte combien de fois les mots de la question apparaissent dans un document, en tenant compte de deux idées : un mot répété compte, mais avec un rendement décroissant ; un mot rare compte plus qu'un mot banal comme «
le ». VectTauri l'utilise côté client (A1/A2) et, via le sparse, côté Qdrant (A3). Voir §7.3 et §7.4.

### RRF (reciprocal rank fusion)

C'est une manière de fusionner plusieurs classements sans comparer leurs scores bruts. Chaque document reçoit, pour chaque classement, un point qui vaut `1 / (constante + rang)`, et on additionne ces points. L'idée est robuste : un document bien classé partout
remonte, même si un score est en cosinus et l'autre en BM25. Le prix est que le score RRF n'est pas une similarité : c'est une fonction des rangs, bornée et sans unité physique. Voir §7.5.

### Rerank (re-classement)

C'est l'étape qui prend les candidats déjà retrouvés et les réordonne avec des critères supplémentaires. Dans VectTauri, le rerank EventBase mélange ressemblance avec la requête, importance déclarée par le modèle, persistance, fraîcheur dans l'histoire et un
bonus d'ancrage par mots présents dans le dernier message. Voir §7.6.

### Qdrant

C'est une base de données vectorielle externe. Elle stocke les vecteurs d'événements et peut chercher à la fois par sens (dense) et par mots (sparse), fusionner et re-classer côté serveur. VectTauri peut l'utiliser en accès direct REST depuis la WebView de
TauriTavern, ou via le plugin serveur Similharity de l'amont VectFox. C'est la voie A3, la plus capable et la seule qui voit toute la collection. Voir §3.4.

### A1 / A2 / A3

Ce sont les trois chemins de recherche. **A1** (Standard+BM25) cherche par sens dans un petit univers sur-échantillonné, puis recalcule un score BM25 local et fait une somme pondérée. **A2** (Standard+Hybrid) fait la même chose mais fusionne par rangs RRF
client. **A3** (Qdrant natif) laisse Qdrant chercher dense et sparse sur toute la collection, avec fusion et éventuellement re-classement côté serveur. Le défaut EventBase force A1 sur backend Standard. Voir §3.4 et §7.1.

### Embedding

C'est la traduction d'un texte en une liste de nombres (un vecteur) telle que les textes proches par le sens ont des vecteurs proches. VectTauri embedde chaque événement à l'écriture et les pièces de la requête à la lecture. La comparaison des vecteurs se fait
le plus souvent par cosinus : un angle entre vecteurs, entre −1 et 1, proche de 1 quand les sens se ressemblent. Voir §3.3 et §8.1.3.

### Sparse (vecteur creux)

C'est l'opposé du dense : au lieu d'une liste dense de nombres abstraits, un vecteur sparse associe des mots à des poids. On peut le lire comme un index inversé pondéré. En A3, chaque mot de l'événement devient un axe, avec un poids qui dépend de sa fréquence
dans le document et dans le corpus. C'est ce qui permet à Qdrant de retrouver un événement par ses mots exacts, même quand sa paraphrase dense est loin de la requête. Voir §7.4.

### StoryArc

C'est la couche qui relie les événements entre eux par des liens typés : chaîne causale, pourquoi, intrigue plus large, suites, et ainsi de suite. Un routeur (`router`) classe la question, un « pick » choisit le fil à suivre, et un « cut » peut couper le bloc
aux lignes gardées. Ces appels coûtent des tokens ; le tour ordinaire est coupé par règle fixe, sans LLM, ce qui est un bon modèle du genre. Voir §3.6 et §8.

### LoreBase

C'est un sélecteur d'entrées de lorebook. Au lieu de déclencher les entrées par mots-clés comme World Info natif, un petit modèle choisit, à chaque réponse, les entrées pertinentes pour la scène : densément (une question oui/non par entrée, Jev) ou en lisant
la table des matières (High Accuracy). Le risque symétrique est le coût : un appel par réponse, et une table qui grandit avec le livre. Voir §8.1.2-F.

### Entity-Lore

C'est la fiche de lorebook écrite automatiquement pour un personnage récurrent. Quand un personnage nommé apparaît assez souvent dans les événements, VectTauri génère une entrée résumant ses traits stables et ses faits marquants, puis la met à jour par vagues.
C'est utile, mais les gros prompts et les réécritures totales en font un poste coûteux (§8, B7).

### AgentMode

C'est un planificateur de recherche. Un petit modèle reçoit les derniers tours et propose jusqu'à six requêtes sous d'autres angles, qui sont ensuite embeddées et cherchées dans les collections. Il ne tourne qu'avec Qdrant, et il est désactivé quand StoryArc
est actif, parce que StoryArc est présenté comme un pas de plus. Aucun gate ne vérifie, avant l'appel, qu'il est nécessaire (§8, B6).

### Jev

Jev est le moteur de décision rapide de LoreBase. Pour chaque entrée candidate, VectTauri pose une question fermée — « cette entrée est-elle pertinente pour la scène ? » — et Jev répond oui/non avec un score. Au-delà de 100 entrées, un pré-filtrage vectoriel
réduit la liste à 100. En dessous, Jev est interrogé sur toutes les entrées, à chaque tour (§8, R7).

### Ghosting

C'est le retrait, du prompt envoyé au modèle de réponse, des anciens messages bruts déjà lus et vectorisés. L'idée est de payer la mémoire une fois : le résumé structuré remplace le texte brut dans le contexte. Le ghosting est conservateur (planchers World
Info, au moins un message gardé), mais il déplace le coût d'extraction avant la réponse quand il est actif (§3.7).

### Fenêtre (window)

C'est le morceau de conversation envoyé au modèle d'extraction. Par défaut, une fenêtre vaut deux messages, sans recouvrement, et en auto-sync une fenêtre vaut un tour (deux messages). C'est la granularité du coût : chaque fenêtre paie le template complet.
Agrandir la fenêtre est le levier de coût n°1 (§8, R3).

### Compaction

Ici, ce mot désigne deux choses voisines qu'il faut distinguer. La **compaction à l'écriture** remplace, à la relecture d'une même fenêtre, les anciennes versions d'événements par les nouvelles (`eventbase-compaction-core.js`). Ce n'est pas une déduplication
sémantique entre fenêtres distinctes, et ce n'est pas une supersession de faits contradictoires (§7.8).

### Termes complémentaires rencontrés dans le rapport

- **Corpus-IDF :** les fréquences des mots calculées sur toute la collection, pour donner à chaque mot un poids de rareté. Voir §7.3.
- **Tokenizer-lock :** le verrou qui fige le mode de tokenisation d'une collection Qdrant à la première écriture. Voir §4 (M2) et §7.2.
- **Timed run :** une exécution bornée dans le temps, annulable, avec des politiques d'échec explicites par étape. Voir §3.8.
- **Search-reuse :** la réutilisation, pendant cinq minutes, du résultat de recherche d'un tour pour un swipe ou une régénération identique. Voir §3.8.

> **Encadré — Verdict de la section 2.** Le vocabulaire du produit est cohérent. Les malentendus ne viennent pas des noms, mais de trois écarts entre ce que les scores affichent et ce qu'ils calculent réellement (§4, §7).

## 3. Comment VectTauri fonctionne aujourd'hui

### 3.1 Vue d'ensemble : une mémoire en événements, pas en résumés

**VectTauri ne résume pas le chat.** Il extrait des événements structurés et les réinjecte à la demande. C'est le principe « less is more » hérité de VectFox (KritBlade) : seuls les événements importants sont stockés, ce qui limite le bruit en recherche.

Le schéma d'événement, version 1.4, contient : `event_type`, `importance` (entier 1-10), `text`, `DateTime`, `cause`, `result`, `characters`, `locations`, `items`, `concepts`, `sub_tags`, `keywords`, `open_threads`, `should_persist`.

Le texte embeddé d'un événement est construit par `buildEmbedText` (`src/features/eventbase/eventbase-schema.js:310-322`) : résumé, temps, cause, résultat, personnages, lieux, objets, concepts, mots-clés et fils ouverts, concaténés. Ce texte unique sert de
document dense et, augmenté d'un suffixe, de document sparse en A3.

### 3.2 Flux d'un message : de la fenêtre à la fiche stockée

**Étape 1 — découpage en fenêtres.** `runEventBaseIngestion` (`eventbase-workflow.js:241`) découpe le chat en fenêtres selon `eventbase-window-grid-core.js:26-29` : `pas = taille − overlap`. Défauts : taille 2 messages, overlap 0 (`src/index.js:295-296`) ; en
auto-sync, un tour vaut deux messages (`src/index.js:301`). Le parallélisme par défaut est de 3 fenêtres à la fois, maximum 8.

**Étape 2 — extraction LLM.** `extractEvents()` (`eventbase-extractor.js:388`, appel `:189-201`) envoie le template fixe d'environ 3 500 tokens (§8), l'extrait de la fenêtre et un bloc de raisonnement plafonné à 600 caractères par message
(`eventbase-extractor.js:51,399-419`). Sortie plafonnée à 2 048 tokens par défaut (`index.js:293`), au plus 3 événements par fenêtre (`index.js:342`), température 0,2, timeout 60 s (`index.js:294`).

**Étape 3 — filtrage et stockage.** Les événements d'importance inférieure à 3 sont jetés **après** le paiement LLM (`eventbase-workflow.js:698-701`). Un appelant en aval insère ensuite 1 texte par événement survivant (`eventbase-store.js:430-508` →
`vector-api.js:452-579`). Le pipeline extract-insert tourne en parallèle pour environ 35 % de temps gagné (`eventbase-workflow.js:299-307`).

**Étape 4 — compactage des relectures.** Quand une fenêtre est relue, la compaction à l'écriture (`eventbase-compaction-core.js:33-62`) remplace les événements de même span écrits avant la plus récente extraction, et réécrit leurs liens StoryArc vers le
premier événement conservé (ou les supprime s'il n'y en a pas). Voir §7.8 pour les limites.

**Gardes déjà en place sur ce flux :**

- empreintes de fenêtres persistantes (hashes normalisés, `eventbase-message-hash.js:38-56`) : une fenêtre déjà extraite n'est jamais repayée ;
- re-envois bornés : 5 s puis 10 s, soit jusqu'à 3 envois par fenêtre en échec (`eventbase-workflow.js:50-56,1038-1065`) ;
- erreurs fatales auth/config/connexion qui arrêtent le run (`eventbase-extractor.js:88-102`) ;
- fenêtre « unfinished » retentée au run suivant, une fois par run (`eventbase-workflow.js:819-824`) ;
- settle-lag : le dernier tour, encore swipeable, n'est pas extrait (`index.js:302-310`) ;
- fenêtre vide : skip sans appel (`eventbase-extractor.js:422-425`), seul gate pré-LLM actuel.

### 3.3 Flux d'une réponse : de la requête à l'injection

**Étape 1 — interception de génération.** L'intercepteur (`src/index.js:501-503`) appelle `eventbase-reply.js:153-249`. Il vide d'abord les blocs des tours précédents, avant tout retour anticipé, y compris sur les prompts « quiet », puis lance les exécutions
minutées.

**Étape 2 — requêtes et pièces.** La requête est le dernier message (keywordQuery) plus un contexte complet (searchText), découpés en pièces. Le cap est de 4 pièces par texte (`eventbase-retrieval.js:330-362`), avec échantillonnage uniforme début/fin — plus le
2+2 historique. L'embedding est partagé entre collections pour un même texte (`getQueryVector`, `vector-api.js:695-728`), avec cache exact et vol partagé.

**Étape 3 — recherche.** Selon la voie A1/A2/A3 (§3.4), chaque pièce cherche dans chaque collection. Cas particulier : chaque couple collection × texte × pièce lance une recherche topK×2 (voir §4, finding 01-17, pour le coût quadratique associé).

**Étape 4 — fusion, rerank, filtres.** Le pipeline EventBase complet (`eventbase-retrieval.js:7-17,641-925`) est :

1. fusion par identité (garde le score maximum) ;
2. filtre importance ;
3. rerank pondéré (§7.6) ;
4. déduplication des quasi-doublons (§7.6) ;
5. filtre de contexte récent ;
6. déduplication contre Core Facts ;
7. variété par type (§7.6) ;
8. top-K (défaut 10, `src/index.js:343`).

**Étape 5 — injections parallèles.**

- EventBase : bloc d'événements retrouvés ;
- Summarizer : les N derniers événements (défaut 15, plafond 10 000 caractères) ;
- Core Facts : les événements épinglés (jusqu'à 30 lisibles, aucun plafond caractères) ;
- StoryArc : bloc de 10 à 40 lignes, routé par LLM si actif ;
- StoryState : note courte de situation (≤2 000 caractères par défaut) ;
- LoreBase : entrées choisies par Jev ou par le pick High Accuracy ;
- Entity-Lore : fiches de personnages récurrents, lues comme du lore.

**Étape 6 — génération principale.** Le modèle de réponse de SillyTavern/TauriTavern génère avec ces blocs. Leur coût fait partie du prompt principal et n'apparaît pas dans les compteurs propres de VectTauri (§8.2).

### 3.4 Les trois chemins A1/A2/A3

Routage : `hybridSideOf`, `vector-api.js:756-759,828-865`.

| Voie | Condition | Univers candidats | Fusion | Score transmis au rerank |
|---|---|---|---|---|
| A1 Standard+BM25 | backend sans `supportsHybridSearch`, ou `keyword_scoring_method='bm25'` | dense ANN seul, sur-échantillonné `min(100, max(10, 2·topK))` | somme pondérée 0,5·cos + 0,5·BM25/max, codée en dur | `vectorScore` = cosinus d'origine |
| A2 Standard+Hybrid | `keyword_scoring_method='hybrid'` (`index.js:204`) | dense ANN seul, sur-échantillonné ×3, cap 100 | RRF k=60 ou pondéré min-max, puis score synthétique maison | score synthétique re-trié |
| A3 Qdrant natif | `supportsHybridSearch()` et `hybrid_native_prefer!==false` (`index.js:253`) | dense et sparse sur toute la collection, prefetch ×4/jambe | RRF serveur k=2 (shim builtin) | cosinus (plugin) ou formule sur `$score` (rerank natif ≥1.13) |

**Point souvent manqué :** pour EventBase, `keyword_scoring_method` global est forcé à `'bm25'` par défaut (`eventbase-search.js:26-32`). Sur Standard, EventBase tourne donc en A1, pas en A2, sauf réglage caché absent des défauts de `src/index.js`. Le rerank
EventBase s'applique ensuite dans les trois voies, avec des sémantiques de score différentes selon la voie — source majeure d'incomparabilité A1/A2/A3 (§7.1).

**A3 est le seul chemin où BM25/sparse voit toute la collection.** Les deux autres restent bornés à l'univers ANN : un événement purement lexical hors des 100 meilleurs voisins denses est invisible en A1/A2, quelle que soit la qualité du score lexical (§7.5).

### 3.5 Les ajouts propres à la lignée VectTauri

Ces modules ne viennent pas de VectFox amont. Ils sont nés chez lunarcadedigital/VectTauri (b) puis développés dans ce dépôt (c) — voir la provenance complète en §6.12.

- **Story State.** Une note courte de situation, injectée à chaque tour. Mise à jour incrémentale toutes les 3 fenêtres par défaut (`story-state.js:627-647`), rebuild manuel par chunks (`story-state.js:507-586`), lock et undo. La note est un prompt LLM complet, pas un patch delta (§8, R5).
- **Core Facts.** Des événements épinglés, toujours injectés, jusqu'à 30 lisibles (`formatCoreFactsBlock`, `eventbase-injection-core.js:468-480`), avec auto-pin des événements persistants de haute importance.
- **Last retrieval.** La trace de ce qui a été injecté ou écarté, et pourquoi (composantes du score, motifs de rejet). C'est un instrument d'observabilité, pas une mesure de pertinence (§7.11).
- **Presence hints.** Des marques « présent / pas présent » dans le bloc, calculées par règles (`eventbase-presence-core.js`).
- **Event variety.** Une pénalité de 15 % par répétition de type d'événement, livrée le 9 décembre (§7.6).
- **Swipe-search reuse.** La réutilisation du résultat de recherche pour un swipe ou une régénération à clé identique, TTL 5 minutes (§3.8).

### 3.6 StoryArc, AgentMode, LoreBase, Entity-Lore : les quatre satellites

**StoryArc** (héritage VectFox) relie les événements par des liens typés. Le routeur (≈250 tokens système, `story-arc-core.js:172-181`) classe la question en forme : `scene`, `chain`, `why`, `bigger_plot`, etc. Le thread-pick (≈517 tokens + liste de tous les
fils, sans cap) et le block-cut (≈767 tokens + bloc) ne tournent que conditionnellement. Les lectures de recette sont lancées **en parallèle du routeur**, avant sa réponse (`agentic-retrieval.js:123-127`) — travail spéculatif (§8, B6).

**AgentMode** (héritage VectFox) est le planificateur multi-requêtes. Système d'environ 1 700 tokens, profondeur par défaut 3 tours tronqués à 3 500 caractères, sortie plafonnée à 2 000 tokens (`constants.js:92`). Il tourne en parallèle du pre-search, sans
gate préalable (§8, B6/R8).

**LoreBase** (héritage VectFox) choisit les entrées de lorebook. Deux moteurs : Jev (une question fermée par entrée) et High Accuracy (le modèle lit la table des matières complète, titre+clés+description de chaque entrée). La scène vaut 6 messages **sans
plafond de caractères** (`lorebase-scene-core.js:19-52`).

**Entity-Lore** (héritage VectFox) écrit des fiches de personnages. Name-check batché, puis une écriture par entité due, avec notes par tranche au-delà de 30 000 tokens estimés (`entity-lore-core.js:48`), et cascade de clés après écriture. C'est le poste «
méga-prompt » de l'inventaire (§8, B7).

### 3.7 Ghosting et Summarizer Injection

Le Summarizer injecte les N derniers événements de la collection du chat (défaut 15 événements, `index.js:317-327`, plafond 10 000 caractères à `index.js:540` en code). Le premier bloc peut dépasser ce plafond, et les balises ne sont pas comptées (§4, 01-7).

Le Ghosting retire du prompt les anciens messages déjà lus (`summarizer-injection.js:284-362`). Il est conservateur par construction :

- plancher World Info, au moins 1 message gardé (`summarizer-injection.js:315-324`) ;
- summaries, messages non lus et copies étrangères jamais retirés ;
- snap-down par batch préservant le préfixe, pour protéger le cache fournisseur.

Quand le ghosting est actif, l'extraction du tour settlé se fait **avant** la réponse (`eventbase-reply.js:187-245`) : le coût est déplacé sur le moment de la génération, pas supprimé.

### 3.8 Exécutions minutées, annulation et réutilisation

**Timed runs** (`src/shared/timed-run.js`) : propagation stricte de l'AbortSignal, politiques d'échec explicites par étape, aucun départ de requête après la fin du run, publication gardée par `run.isCurrent()` avant chaque `setExtensionPrompt`. C'est le
mécanisme le plus sain du dépôt (§4, « ce qui est sain »).

**Budget de temps** (`src/shared/retrieval-budget.js`) : base 15 s [3 s ; 120 s], planner Agent 30 s, requête 10 s, extra StoryArc = 3×planner + requête, uniquement si Qdrant (`retrieval-budget.js:183-188`). Le dépassement rend un tour sans mémoire,
proprement. Le bug historique n°16 (planner 30 s > budget 15 s) est corrigé et testé.

**Réutilisation au swipe** (`eventbase-search-reuse.js`) : clé complète (chat, textes, collections+rôles, réglages scalaires), TTL 5 minutes, époque anti-course (`:82-114`), oublis systématiques sur écritures, épingles, merges et retraits. Limite résiduelle :
les réglages objet ou tableau sont exclus de la clé (§4, 01-13).

**Annulation des appels en vol : la limite réelle.** La file d'appels n'annule que l'attente (`call-queue.js:16-19,106-148`). Un appel déjà parti n'est pas annulé sur plusieurs sites : extraction manuelle (`eventbase-workflow.js:651-665`), liens StoryArc
(`story-arc-links.js:84-112`), clés LoreBase (`lorebase-connection.js:109-116`), Entity-Lore (`lorebase-connection.js:130-133`), StoryState (ni queue ni signal, `story-state.js:293-305`), vecteurs LoreBase (`lorebase-vectors.js:411`). Voir §4 (B2) et §8.

> **Encadré — Verdict de la section 3.** L'architecture est lisible : extraction par fenêtres, trois voies de recherche explicites, rerank traçable, exécutions minutées qui dégradent proprement. Les défauts ne sont pas dans la plomberie, mais dans la
> sémantique des scores et dans le coût par fenêtre (§4, §7, §8).

## 4. Bugs

### 4.0 Comment lire cette section

Chaque finding est numéroté avec un identifiant stable repris des notes : `01-x` pour le retrieval/injection, `B-x` pour les appels LLM, `M-x`/`F-x` pour les backends/transport, `S-x`/`Q-x`/`R-x` pour sécurité/qualité/robustesse.

**Sévérités.** Les notes 01 utilisent P2/P3. Les notes 02 utilisent Critique/Élevée/Moyenne/Faible. Les notes 03 utilisent Majeur/Moyen/Faible. Les notes 04 utilisent Moyenne/Faible/Faible-Moyenne. Le tableau maître conserve la sévérité d'origine et ajoute une
lecture P0-P3 harmonisée :

- **P0** : perte de données, corruption, ou coût incontrôlé en régime courant.
- **P1** : défaut majeur conditionnel, ou coût/faux résultat en régime courant.
- **P2** : défaut confirmé de qualité ou d'observabilité, impact réel mais borné.
- **P3** : mineur, latent, ou conditionné à un réglage non standard.

**Statuts.** Confirmé = lu dans le code au HEAD `59a0030d`. Probable/Suspect = chaîne plausible dont un maillon dépend de l'hôte ou d'un plugin absent. Écarté = hypothèse vérifiée et rejetée après lecture (listée en §4.5).

**Origines.** Chaque finding majeur porte une étiquette : `[VectFox amont]` (KritBlade, y compris plugin Similharity), `[VectTauri lunarcadedigital]` (b, état ≤18 nov. 2026), `[Samsli69 ce dépôt]` (c, rebase + ajouts propres), `[Adaptation TauriTavern]`
(jonction shim/WebView/Qdrant direct). La provenance détaillée a→b→c est en §6.12. Quand l'attribution est incertaine, elle est dite incertaine.

### 4.1 Tableau maître — retrieval et injection (01)

| ID | Sév. | Statut | Preuve (file:ligne) | Scénario / impact en clair | Correctif proposé | Effort |
|---|---|---|---|---|---|---|
| 01-1 | P2 | Confirmé | `builtin-qdrant.js:1098-1112` ; `eventbase-retrieval.js:691-698` ; `index.js:410` | Le rerank natif multiplie un score RRF, pas un cosinus : similarité sous-pondérée (~0,03-0,66×0,55 au lieu de 0-1×0,55), importance/persist/récence relatives surpondérées. Actif par défaut. | Soit `rrfScoreScale≈3`, soit lookup cosinus parallèle comme le plugin (`qdrant.js:986-1053`) | S-M |
| 01-2 | P2 | Confirmé | `bm25-scorer.js:339-386,505-528` ; contraste `sparse-vector-encoder.js:57-68` | TF d'index vaut ~1 partout : la saturation BM25+ est inopérante en A1/A2 | `dedupe:false` dans `indexDocuments`, comme l'encodeur sparse | S |
| 01-3 | P2 | Confirmé | `eventbase-retrieval.js:389-418` ; `eventbase-workflow.js:1385,1439-1442` | Échecs d'archives logués puis avalés, mis en cache de réutilisation 5 min : mémoire incomplète sans toast ni compteur | Compteur d'échecs archives remonté au workflow ; ne pas mettre en cache une recherche partielle | S-M |
| 01-4 | P2 | Confirmé | `corpus-stats.js:58,110,184,193-205,264-267` | Au-delà de 10 000 chunks, N/df/avgLen tronqués en silence ; scan non annulable dans la requête | Lire `hasMore`/`total`, avertir, passer le signal à `getCorpusStats` | S-M |
| 01-5 | P2 | Confirmé | `eventbase-retrieval.js:671-684,825-831,867-872` ; commentaire `:662-670` | Standard sans plugin : coercition du poids cosinus calculée puis ignorée ; boost ancre ~2,2× trop lourd ; `debug.weights` faux | Utiliser `rerankWeights` coercés dans le scoring JS réel | S |
| 01-6 | P2 | Confirmé | `eventbase-retrieval.js:74-83,860-872` ; `builtin-qdrant.js:1110` | Tout événement futur/cross-chat reçoit récence 1,0 ; événement sans date ~0,03. JS et natif divergent | Clamper l'âge par frame de conversation ; distinguer « sans date » de « très ancien » | S-M |
| 01-7 | P2 | Confirmé (absence) | `eventbase-injection-core.js:7-8` ; `formatCoreFactsBlock:468-480` ; `story-arc-core.js:152-158` ; seul plafond : `summarizer-injection.js:540` | Aucun budget global caractères/tokens à l'injection : dépassement silencieux côté hôte | Allocateur inter-blocs avec budget dur en caractères/tokens (rang 16, §6) | M |
| 01-8 | P3 | Confirmé | `hybrid-search.js:150,193-225,348-387` | A2 : rappel borné à l'ANN-100, puis RRF re-trié par constantes maison (0,55/0,45, K=3, +8 %, 0,55/0,6) ; réglages de poids ignorés en branche RRF | Rendre les constantes réglables ou assumer et documenter le score synthétique | M |
| 01-9 | P3 | Confirmé (impact partiel) | `eventbase-retrieval.js:295-304,427-429,471-477,800` ; `bm25-scorer.js:716-721` | Dédups et échappatoire 0,75 comparent des scores d'échelles différentes selon la voie ; BM25 normalisé par lot du voisinage | Normaliser sur `vectorScore` (cosinus) là où un seuil de similarité est appliqué | M |
| 01-10 | P3 | Confirmé (builtin) | `builtin-qdrant.js:1091-1096` ; contraste `eventbase-retrieval.js:818,504-505` | En rerank natif, événements sans `importance` ou sans `source_window_end` exclus alors que le JS les conserve | Défauts serveur alignés sur le JS (importance absente = passe ; fenêtre absente = -1) | S |
| 01-11 | P3 | Suspect | `eventbase-retrieval.js:186-205` ; `eventbase-search.js:122-131` ; défaut 0 à `index.js:347` | Événement entré par jambe sparse hors des 64 premiers dense éliminé dès que le seuil > 0 | `vectorScore` sparse ou fenêtre dense alignée sur les deux jambes | S-M |
| 01-12 | P3 | Suspect | `retrieval-budget.js:183-188` ; `story-arc-retrieval.js:334-338` | Budget temps StoryArc sous-estimé quand merges sérialisent listing→pool : tour perdu alors que chaque étape est dans son délai | Compter listing+pool séquentiels quand merges actifs | S |
| 01-13 | P3 | Suspect | `eventbase-search-reuse.js:31-36,44-59` ; `agentic-retrieval.js:950` | Clé de réutilisation swipe exclut réglages objet (motifs Text Cleaning) : requêtes planifiées potentiellement périmées, TTL 5 min | Inclure un hash des motifs actifs dans la clé | S |
| 01-14 | P3 | Suspect | `summarizer-injection.js:448-457,413` ; écarté pour builtin `builtin-qdrant.js:813-846` | Page partielle acceptée si un plugin externe tronque à `scrollLimit:500` en une seule page | Exiger `!hasMore` ou boucler sur les pages quel que soit le transport | S |
| 01-15 | P3 | Suspect | `summarizer-injection.js:83-97,315-324` | Si le refresh WI échoue, profondeur WI en cache périmée conservée en silence : fantômage hors prompt possible | Journaliser la péremption ; replier sur profondeur conservatrice | S |
| 01-16 | P3 | Confirmé (mineur) | `eventbase-injection-core.js:237-242,326-346,315-317` | En-tête multi-conversations annonce un tri global que le code ne fait pas (groupé par conversation) | Corriger l'en-tête ou trier réellement par `message_order` | S |
| 01-17 | P3 | Confirmé (perf) | `eventbase-retrieval.js:56-65,881-889` ; `event-variety-core.js:40-51` ; `story-arc-retrieval.js:41,147-153` | Complexités quadratiques au fil du tour ; listing StoryArc 50 000 sans lecture de `hasMore` | Pré-calculer les ensembles ; lire `hasMore` du listing | M |

### 4.2 Tableau maître — appels LLM et embeddings (02 : B1-B13)

| ID | Sév. d'origine (P) | Statut | Preuve (file:ligne) | Scénario / impact en clair | Correctif proposé | Effort |
|---|---|---|---|---|---|---|
| B1 | Critique (P1 coût) | Confirmé | `eventbase-schema.js:390-398` ; `index.js:295` ; `eventbase-extractor.js:205-207` | Template 13 968 car. (~3 492 tok) ré-envoyé par fenêtre de 2 msgs : ~175 k tok/100 msgs de fixe seul ; usage jeté | Fenêtres adaptatives/batching (§8 R3) ; journaliser `usage` | M |
| B2 | Élevée (P1/P2) | Confirmé | `call-queue.js:16-19,106-148` ; sites §4.4.2 | Stop/timeout n'annule que l'attente : appels en vol facturés sur 6+ sites | Passer le signal de run aux appels en vol ; compter les réponses post-abort | M |
| B3 | Élevée (P2) | Confirmé (mécanisme) / Suspect (runtime ST) | `llm-provider-call.js:265-310` ; `connection-profiles.js:196-205` ; `public-api-core.js:202-214` ; `timed-run.js:427-451` | Si ST wrappe `custom.signal`, marqueur perdu et timeout VectFox perdu : génération facturée en arrière-plan | Détection runtime « réponse après annulation » comptabilisée | S-M |
| B4 | Élevée (P1 panne) | Confirmé | `eventbase-workflow.js:763-807` ; `vector-api.js:356-390,198-353,487-521` ; `constants.js:120-134` | Tempête de retries embeddings : jusqu'à ~48 POST par batch en panne (borné en pratique par coupe-circuit fatal/config) | Budget total de tentatives partagé (§8 R11) | S |
| B5 | Élevée (P2) | Confirmé | `agentic-retrieval.js:713-732` ; `story-state.js:637-642` ; `eventbase-workflow.js:819-824` ; exception `eventbase-chat-sync.js:171-175` | Aucun circuit-breaker par réponse : planner/router/pick/StoryState/extraction repayeés à chaque échec persistant | Mini circuit-breaker par connexion/feature, reset au succès | M |
| B6 | Élevée (P2 coût) | Confirmé | `agentic-retrieval.js:123-127,586,391-405` ; `eventbase-retrieval.js:174-181,186-205,719-723` | Travail spéculatif/doublé : recette StoryArc avant routeur jetée si échec ; routeur payé sur tour ordinaire ; planner avant vérification ; double embedding keyword⊂searchText | Gates avant appel (§8 R2/R8) ; recette après décision routeur ou pari documenté | M |
| B7 | Moyenne (P2) | Confirmé | `entity-lore-core.js:48` ; `entity-lore.js:839-845,1004-1007,1037-1042,1161-1165` | Entity-Lore : slice unique 30 000 tok, notes séquentielles, rewrite total sans cache, name-check répété, clés possiblement doublées | Seuil de slice ~8-12 k + cache de notes ; corriger la cascade de clés | M |
| B8 | Moyenne (P2) | Confirmé | `lorebase-pick-core.js:94-98` ; `lorebase-scene-core.js:19-34` ; `lorebase-reply-core.js:295-323` ; `lorebase-keys.js:178-192` | High Accuracy : TOC non bornée, scène 6 msgs non capée, aucune réutilisation swipe ; clés : 3 asks identiques sans feedback | Pré-filtrage/bornage TOC (§8 R7) ; réutilisation swipe (§8 R1) ; feedback d'erreur aux asks | M |
| B9 | Moyenne (P2) | Confirmé | `story-state.js:507-586,295,422-429,549-572` | Rebuild all-or-nothing sans checkpoint ; comptabilité fausse (`eventBase`) ; résultat payé jeté si lock/édition pendant l'appel | Checkpoint par chunk ; label propre ; contrôle avant appel | M |
| B10 | Moyenne (P3 coût) | Confirmé | `eventbase-workflow.js:1367` ; `eventbase-reply.js:73-87` ; `lorebase-reply.js:432-446` | Previews/API/Query Tester hors mémoïsation : `/vf-search` et API publique repaient planner/router/embeddings à chaque appel | Réutilisation à texte identique aussi pour dryRun (§8 R9) | S-M |
| B11 | Moyenne (P2 panne) | Confirmé | `index.js:151-152` ; `model-call-queue.js:50-55` ; `lorebase-reply.js:462-472` ; `vector-api.js:695-746 vs 553-556` | Rate-limit génération désactivé par défaut (0) et contournable : concurrence caller-dépendante → 429 → retries B4 ; embeddings query hors queue rate-limitée | Défaut de rate-limit non nul ; passer les embeddings query par la même queue | S |
| B12 | Moyenne (P2 obs.) | Confirmé | `llm-call-report.js:119-126` ; `lorebase-jev.js:95-98` ; `eventbase-chat-sync.js:192-197` ; `eventbase-workflow.js:531-533` ; site #24 §8 annexe | Observabilité des coûts trouée : embeddings jamais rapportés, usage extraction/StoryState/liens jeté, prix OpenRouter sans cache ni timeout | Ledger interne (§8 R4) ; rapporter embeddings ; corriger label StoryState | S-M |
| B13 | Faible (P3) | Confirmé | `eventbase-extractor.js:399-425` ; `eventbase-search-reuse.js:19-36` ; `embedding-cache.js:29,96-99` ; `builtin-embedding.js:79-88` ; `eventbase-workflow.js:803-806` | Petits gaspillages : garde excerpt vide aveugle aux lignes `Speaker:` ; events filtrés après sortie ; cache embedding session seul ; builtin embedding sans timeout propre ; wording « 3 retries » pour 3 tentatives | Petits durcissements site par site (§4.4.2) | S |

### 4.3 Tableau maître — backends, transport, données (03 : M1-M11, F1-F7)

| ID | Sév. d'origine (P) | Statut | Preuve (file:ligne) | Scénario / impact en clair | Correctif proposé | Effort |
|---|---|---|---|---|---|---|
| M1 | Majeur (P1 données) | Confirmé | `settings-panel.js:1065-1088 vs 1046-1052` ; `backend-registry.js:276-305,325-326` ; `builtin-qdrant.js:39-40,427-434` ; `tokenizer-lock.js:22,33-49` | Changement host/port/URL Qdrant sans reset : écritures sur l'ancien serveur (split-brain) ; sentinel tokenizer clé par nom sans URL | Appeler `resetBackendHealth()` sur changement d'adresse, comme sur le toggle cloud | S |
| M2 | Majeur (P1) | Confirmé | `builtin-qdrant.js:511-527,627,674-685,1493-1514` | Sentinel tokenizer mono-point en multitenancy : purge filtrée puis re-vectorisation impossible à vie ; premier tenant fige le mode | Sentinel par tenant ou purge du sentinel avec la collection | M |
| M3 | Majeur (P1 qualité) | Confirmé | `builtin-similharity.js:473-485,531-543,260-269` ; `builtin-qdrant.js:708-709,878-903` ; seul garde : `lorebase-vectors-core.js:120-146` | Changement de modèle d'embedding à dimension égale : vecteurs périmés jamais ré-embeddés, scores absurdes injectés ; dimension différente : requête vide silencieuse en Standard natif | Filtrer/comparer `embeddingModel` à la requête ; forcer ré-embedding sur changement | M |
| M4 | Majeur (P1 données) | Confirmé | `collection-export.js:425-452,572-590,620-628,746-762` | Import « overwrite » destructif avant insertion, non atomique : échec mi-lot = collection partielle ; insert direct sans retry/hedge | Import dans collection temporaire puis bascule, ou restauration sur échec | M-L |
| M5 | Moyen (P2 données) | Confirmé | `collection-export.js:98` | Export tronqué silencieusement à 50 000 chunks | Avertir/paginer l'export au-delà de 50 000 | S-M |
| M6 | Moyen (P2) | Confirmé | `new-chat-auto-sync.js:25` ; `collection-metadata.js:303` ; `collection-loader.js:682,924-926` | `madeForNewChat` jamais réinitialisé : métadonnées/locks zombies permanents, exemptés de cleanup | Réinitialiser le drapeau après consommation | S |
| M7 | Moyen (P2) | Confirmé | `builtin-store.js:75-81,94-98,297-331` ; `collection-loader.js:150-152` ; `builtin-similharity.js:775-815` | Store builtin : cache négatif permanent de session ; registre `global*` non persisté (crash = vecteurs invisibles) | Borner le cache négatif (TTL/retry) ; `saveSettingsDebounced` sur mutations `global*` | S-M |
| M8 | Moyen (P1 données) | Confirmé | `standard.js:200-202,222-227` ; `collection-loader.js:856-872,927-931` ; `collection-metadata.js:314-317` | Un 500 transitoire peut élaguer une collection Standard (probe conclut absent, désinscription, purge des locks) | Distinguer unreachable de absent sur 5xx ; ne pas élaguer sur erreur transitoire | S-M |
| M9 | Moyen (P3) | Confirmé | `builtin-qdrant.js:701-717,595-603` ; `qdrant.js:382-413` | Payload Qdrant : `type`/`sourceId` écrasés par défauts à l'écriture (impact limité, filtres sur `content_type`) | Envoyer les vrais filtres ou retirer les champs trompeurs | S |
| M10 | Moyen (P2) | Confirmé | `settings-panel.js:1112-1118` ; `qdrant-target.js:64-69` | Toggle multitenancy instantané sans migration ni avertissement : collections existantes invisibles (0 résultat) | Avertissement + aide à la re-vectorisation avant bascule | S-M |
| M11 | Moyen (P2 panne) | Confirmé | `builtin-qdrant.js:221,265-289` ; `vector-api.js:198-353,503-548` | Amplification de retries réseau : jusqu'à ~48 tentatives HTTP/lot, handlers hedge en arrière-plan ; idempotent mais charge latente | Recoupement avec B4/R11 : budget global de tentatives | S |
| F1 | Faible (P3) | Confirmé | `builtin-similharity.js:656-674,567-568` | Purge Standard builtin : échec natif masqué en succès ; vecteurs natifs orphelins (fuite redb), exactitude protégée par jointure hash | Remonter l'échec natif en avertissement visible | S |
| F2 | Faible (P3 latent) | Confirmé | `builtin-qdrant.js:473-495,698-700` | `ensureCollection` ne réconcilie pas la config sparse d'une collection existante | Vérifier/réconcilier la config sparse à l'ouverture | S |
| F3 | Faible (P3) | Confirmé | `similharity-plugin.js:58-70,112-127` ; `qdrant.js:633-637` | Version requise Similharity jamais relue si le manifest échoue au seul probe : `isCurrent` faux à vie, purge multitenancy refusée | Relire la version à l'usage, pas seulement au probe | S |
| F4 | Faible (P3) | Confirmé | `sparse-vector-encoder.js:12-13,29-36` | Collisions FNV-1a 32-bit surestimées « négligeables » : ~25 % de collision dès 50k tokens uniques (recoupement agent 10, §7.4) | Corriger le commentaire ; envisager hash 64-bit/double hash si corpus grand | S (doc) |
| F5 | Faible (P3 latent) | Confirmé | `builtin-transport.js:14-25,34-36` | Transport Request-object cassé : URL reconnue, corps/signal perdus ; aucun appelant interne | Transmettre l'objet Request complet ou le refuser explicitement | S |
| F6 | Faible (P3 latent) | Confirmé | `builtin-qdrant.js:946-949,962-964` ; `qdrant.js:458-465` | Delete/update Qdrant sans scope tenant : rate les points UUID ; appelants internes toujours filtrés | Exiger le scope tenant sur les routes d'écriture | S |
| F7 | Faible (P3, 5 sous-cas) | Confirmé | voir §4.6.3 | Migrations destructives ou mortes : pushes forcés sans backup ; `migration_eventbase_progress` supprime même les chats écartés ; clés ChunkBase génériques ; `migrateLegacyApiKeys` supprime le plaintext si l'écriture secret échoue ; préfixe migration possiblement mort | Backup avant push forcé ; ne pas supprimer le plaintext avant écriture secret confirmée ; auditer le préfixe | M |

### 4.4 Tableau maître — sécurité (S), qualité (Q), robustesse (R) (04)

| ID | Sév. (P) | Statut | Preuve (file:ligne) | Impact en clair | Correctif proposé | Effort |
|---|---|---|---|---|---|---|
| S1 | Moyenne, haute si jieba (P2) | Confirmé | `bm25-scorer.js:36,79` ; défaut intl `language-modes.js:32` ; mode TW vendorisé `:43-45` | Import CDN sur branche mutable `gh-pages`, exécuté dans la page : compromission amont = clés + chat + APIs WebView | Vendorer le module jieba classique comme le mode TW | S-M |
| S2 | Moyenne (P2) | Confirmé | `builtin-credentials.js:56-65,82-90` ; `builtin-store.js:182-193,51` ; `api-key-boxes.js:70` ; `jev-key-box.js:35` ; `index.js:665` | Clés en clair dans le store WebView (ou dans `extension_settings` en repli) : tout JS de la page peut les lire | Réduire la surface : pas de repli settings en clair ; documenter le chiffrement hôte **non vérifié** | M |
| S3 | Faible-Moyenne (P3) | Confirmé | `builtin-credentials.js:94,104-125,136-145` ; test `credential-safety.test.js:52-58` | Fallback `/api/secrets/find` rapatrie les clés en clair quand l'hôte l'autorise | Garder le verrou 403 ; ne pas élargir l'allowlist | S (déjà borné) |
| S4 | Faible (P3) | Confirmé | `builtin-embedding.js:254,279-280` ; `api-keys.js:238-451` ; `credential-safety.test.js:60-68` | `embedding_custom_api_key`/`embedding_electronhub_api_key` jamais migrées, lues en priorité en clair depuis un settings hérité | Ajouter ces deux champs à la migration+drain de `api-keys.js` | S |
| S5 | Faible-Moyenne (P3) | Confirmé | `builtin-transport.js:30-37,16` ; `backend-registry.js:20` | Monkey-patch global de `fetch`, jamais restauré : intercepte tout le namespace plugin, perd corps/signal des `Request(...)` | Borner le patch ; transmettre `init`/Request complet (recoupement F5) | M |
| S6 | Moyenne multi-extension (P2) | Confirmé | `public-api.js:258-267,145-162,189-206` ; `public-api-eventbase.js:163-164,225-244,215-218` ; bornes `public-api-core.js:295-306` | Public API : lectures sans consentement (toute collection nommée), `search` coûteux sans owner ni question | Consentement ou plafond de coût sur `search` ; scoper les lectures au chat ouvert par défaut | M |
| S7 | Faible-Moyenne (P3) | Confirmé | `public-api-questions-core.js:43-48,181-248` ; `public-api.js:259` ; `popup.js:54-56` | Consentement d'écriture à `owner` auto-déclaré, falsifiable ; `globalThis.VectFox` remplaçable. Garde-fou UX/anti-accident, pas frontière de sécurité | Assumer le modèle ; lier l'owner à la durée de chargement (déjà) + journaliser | S (doc) |
| S8 | Faible-Moyenne si toastr HTML (P3) | Suspect | ~148 appels `toastr.*` ; ex. `database-browser.js:521,1584` ; `llm-provider-call.js:404` ; chaine via `collection-import-core.js:36-40` → `collection-export.js:693` | XSS stockée possible via nom de collection importé affiché en toast — **dépend de toastr hôte, non vérifié** (cf. Q2) | Vérifier côté hôte ; défense en profondeur : échapper les interpolations toast | S |
| S9 | Faible (P3) | Confirmé (échappement) / Suspect (exploit) | `settings-panel.js:685,2010-2012,2049-2051` ; proxy `:628-640` | Listes de modèles : `$('<div>').text().html()` dans un attribut n'échappe pas `"` | Utiliser `escapeHtmlAttribute` ; corriger les 2 copies (Q3) ensemble | S |
| S10 | Faible-Moyenne conditionnelle (P3) | Confirmé (absence) / Suspect (chaîne) | `builtin-embedding.js:71-77,260-284` ; `builtin-qdrant.js:408-436,211` ; `builtin-decisions.js:81-83,14-17` ; garde-fous `builtin-safety.js:62-70` | URLs utilisateur sans allowlist protocole/hôte sur les chemins qui envoient une clé ; chaîne via profil/backup tiers. `redirect:'error'` déjà en place | Allowlist http/https + avertissement sur hôte non-local en clair | S-M |
| S11 | Faible (P3) | Confirmé (absence de borne) | `png-export.js:157,168,207,267-290` ; entrée plafonnée `database-browser.js:432-435` | Bombe de décompression PNG : zTXt sans borne de sortie, auto-DoS de l'onglet par fichier partagé | Aborter la décompression au-delà d'une borne de sortie | S-M |
| S12 | Faible-Moyenne (P3) | Confirmé | `text-cleaning.js:426-435,441-455,627,636-647` ; `text-cleaning-dialog.js:197` ; chemins `eventbase-reply.js`, `eventbase-workflow.js:1353,1474` | ReDoS par pattern importé, synchrone sur le chemin reply ; heuristique incomplète, patterns manuels sans garde, fichier lu sans plafond | Plafond de taille d'import ; garde ReDoS élargie ; avertissement à l'import | M |
| S13 | Faible (P3) | Confirmé | `standard.js:383` ; `eventbase-extractor.js:479,573` ; `llm-provider-call.js:669` ; logger `log.js:9-16,50` ; diagnostics `diagnostics-dialog.js:125-140,211-221` | Dumps de contenu chat/réponses LLM en `warn` inconditionnel, copiables dans les rapports de support | Replier ces dumps en `trace` gaté, conformément à la spec du logger | S |
| S14 | Faible (P3) | Confirmé | `slash-commands.js:92-108,75-90` ; bon pattern `:111-125` ; bornes `slash-commands-core.js` | `/vf-search` et `/vf-enable` sans confirmation : coût modèle / bascule master déclenchables par STscript tiers | Aligner sur `/vf-sync` : confirmation avant action coûteuse ou bascule | S |
| S15 | Faible (P3) | Confirmé | Bon élève : `lorebase-files-core.js:27-115`, `story-arc-links-core.js:452-474`, `collection-export.js:572-591`. Trous : `collection-export.js:336-411,640-646,719,717,550,813` | Validation d'import inégale : métadonnées/settings/listes copiés sans contrôle de forme ; crash sur `chunk.text` non-chaîne | Appliquer uniformément la discipline déjà présente (`eventbaseProgress` filtré champ par champ) | M |
| Q1 | Moyenne maintenabilité (P2 proc.) | Confirmé | `settings-panel.js` 2136 l. (`bindSettingsEvents` ~1808 l., `:329`) ; `database-browser.js` 2107 l. ; `builtin-qdrant.js` 2037 l. ; `eventbase-workflow.js` 1747 l. ; 77 189 lignes hors vendor | Fichiers/fonctions géants : régressions silencieuses aux refontes ; surface UI concentrée là où vivent S9/Q5 | Découper `bindSettingsEvents` par panneau ; aucun correctif runtime urgent | L (refactor) |
| Q2 | Moyenne processus (P2 proc.) | Confirmé | `tools/check-host-imports.mjs:27-28` ; `check-profile-request-signal.mjs:26-27` ; `.dependency-cruiser.cjs:41-47` ; imports directs `builtin-qdrant.js:991,1847`, `builtin-similharity.js:1006` | Deux gates hôte sautées en silence (exit 0) : règle façade hôte violée sans signal. **Recoupe 06 §1.5/§1.6** | En CI : checkout ST obligatoire + échec si SKIP ; en local : avertissement dans `npm test` | S-M |
| Q3 | Faible (P3) | Confirmé | `npm run list:duplicates` : 16 clones/225 lignes (0,29 %) ; baseline `.jscpd-baseline.json` 19 empreintes ; clone `settings-panel.js:2006-2014↔2045-2053` | Baseline jscpd périmée (ne peut que tolérer) ; rendu de listes de modèles dupliqué (S9) ; clones PNG (S11) et text-cleaning (S12) | Régénérer la baseline ; dédupliquer les 3 zones sensibles | S-M |
| Q4 | Faible (P3) | Confirmé | `knip.jsonc:10` ; `providers.js:98-117` commentés ; défauts `index.js:156-173` ; `builtin-embedding.js:252-286` | Code mort toléré : ignores knip, providers commentés avec champs orphelins, chemin electronhub/custom sans writer UI | Documenter ou retirer ; nettoyer les défauts orphelins | S-M |
| Q5 | Faible (P3) | Confirmé | `builtin-store.js:218-219` ; `builtin-credentials.js:87-89,122-124` ; `builtin-qdrant.js:388-390,446-448` ; `network-startup.js:152` ; ~80 `void …` | Erreurs silencieuses ciblées : store→« absent », clés→`''`, backfill index sans log, version serveur→`null` | Logger au moins en `warn` les dégradations muettes à impact | S-M |
| Q6 | Faible-Moyenne processus (P3) | Confirmé | aucun `.github/` ; `vitest.config.js:56-61` sans seuils ; `package.json:8` ; e2e `Eventbase-test.spec.js` 2898 l., `playwright.config.js:9-10` | Pas de CI, pas de seuils de couverture, e2e mono-spec non-headless à URL personnelle codée en dur | CI minimale (lint+tests+gates non-SKIP) ; seuils planchers ; e2e paramétré | M |
| Q7 | Faible (P3) | Confirmé | 105 `let` module/48 fichiers ; `window.VectFox_LastGhost` (`summarizer-injection.js:354`, lu `settings-panel.js:1279`) ; `globalThis.VectFox` (S7) ; clé Qdrant module `builtin-qdrant.js:39-47,438-439` | État global mutable : readout cosmétique écrasable, clé en variable module tant qu'initialisée | Encapsuler l'état de session ; purger la clé module après usage si possible | M |
| Q8 | Faible (P3) | Confirmé | `.dependency-cruiser.cjs` 11 règles vertes sur 345 modules ; exceptions = imports dynamiques directs de Q2 + monkey-patch S5 | Couplage : règles solides, trois exceptions qui contournent la façade | Ramener les 3 imports directs dans `src/sillytavern/` | S-M |
| R1 | Moyenne robustesse (P2) | Confirmé (structure) | `index.js:514,659-664,706,727,735-745,748-781,784` ; `slash-commands.js:34` | Init monolithique ~270 lignes sans try/catch englobant : un sous-système qui jette tue `vectfox_ready`, la Public API et les handlers suivants | Isoler chaque étape d'init (pattern déjà utilisé pour `migrateLegacyApiKeys`) | S-M |
| R2 | Faible (P3) | Confirmé | ~30 `eventSource.on(...)` non gardés ; seul site défensif `connection-profiles.js:76-84` ; 18 noms d'événements | Événements ST non gardés : renommage hôte = fonctionnalité morte en silence, pas de crash | Garde + log unique par événement absent, sur le modèle du site défensif | S-M |
| R3 | Faible-Moyenne (P3) | Confirmé | `__TAURI_RUNNING__` (`builtin-credentials.js:28-30`, `backend-registry.js:20`) ; `__TAURITAVERN__.api` (`builtin-store.js:49`) ; `__TAURI__.http`/`__TAURITAVERN__.http` (`builtin-qdrant.js:138-144`) | Trois détections TauriTavern incohérentes : dégradations croisées silencieuses selon les formes exposées par l'hôte | Point de détection unique à capacités explicites | M |
| R4 | Faible-Moyenne (P3) | Confirmé | `builtin-store.js:46-64,75-81,94-98` ; sonde plugin `similharity-plugin.js:112-127` ; recoupement M7 | Probe store TT cachée à vie + candidat jeté si un autre jette : repli settings définitif dès le premier appel trop tôt (dont clés en clair, S2) | Ne pas jeter le candidat poussé ; TTL/retry du cache négatif | S-M |
| R5 | Faible (P3) | Confirmé | Bien défendu : `connection-profiles.js:27-31,76-84`, `api-keys.js:108-121`, `settings-panel.js:654-668`, `bm25-scorer.js:90,143-165`. Fragile : `connection-profiles.js:14,28-30`, `slash-commands.js:10`, `vector-storage.js:10`, `manifest.json:11` + `similharity-plugin.js:61` | `getContext()` suppose le global ST ; champ manifest mal orthographié mais cohérent en interne (invisible pour l'outillage externe) | Optional chaining + réponses « indisponible » plutôt qu'exception ; corriger l'orthographe avec alias lu | S |
| R6 | Faible (P3) | Confirmé | Bornés : `builtin-qdrant.js:25,225-233`, `builtin-decisions.js:21,173`. Non bornés : `collection-loader.js:528,735,763,814`, `collection-export.js:89`, `chunk-visualizer.js:146,222` | Fetchs sans timeout sur chemins collections/plugin : plugin pendu = découverte/export bloqués indéfiniment | Timeout + signal sur les fetchs directs collections/browser | S-M |
| R7 | Faible (P3) | Confirmé | `html-escape.js:29-32` vs `:20-21` ; usage `lorebase-selection-markup.js:422-424` | `escapeHtmlAttribute` rend `''` pour tout non-string : uid numérique importé = sélection cassée sans erreur | Aligner sur `String(value ?? '')` comme `escapeHtml` | S |
| R8 | Faible (P3) | Confirmé | `production-tests.js:42-60` | Sweep diagnostics destructif sur noms réservés `vf_test_*`/`VectFox_diag*` : vraie collection utilisateur ainsi nommée serait purgée | Ne purger que les collections créées pendant le run | S |
| R9 | Faible (P3) | Confirmé | Forts : `popup.js:54-56`, `index.js:735-745`, `progress-tracker.js`. Dettes : S14, Q5, `public-api-questions-core.js:166-169` | UX technique : dialogues destructifs bien centrés, mais `/vf-search` sans confirmation, erreurs muettes, réponses PublicAPI en mémoire de chargement seule | Aligner les dettes sur les patterns déjà présents | S-M |

### 4.5 Détail — retrieval et injection (01-1 à 01-17)

**01-1 [P2][Confirmé][Adaptation TauriTavern sur design Héritage VectFox] — Rerank natif Qdrant : le « cosinus » est un score RRF.** Preuve : `src/features/vector-backend/builtin-qdrant.js:1098-1112` multiplie `weights.cosine × rrfScoreScale × $score`, où
`$score` est le score de fusion RRF de la prefetch interne (L.1100-1102), pas une similarité cosinus. `rrfScoreScale` n'est jamais envoyé par le client (`rerankParams` sans échelle, `eventbase-retrieval.js:691-698` ; défaut 1 à L.1083 du builtin). Impact :
avec RRF k=2 Qdrant, la jambe « similarité » vaut environ 0,03-0,66 × 0,55 au lieu d'un cosinus 0-1 × 0,55 (chemin JS L.862-872) ; importance/persist/récence pèsent relativement beaucoup plus que configuré. Le mode compare (L.207-236) montre la divergence,
mais le défaut de fabrication demeure. Le rerank natif est actif par défaut (`eventbase_native_rerank: true`, `src/index.js:410`). Blame : builtin `sam e449a2b0`. **Recoupe l'agent 10 (§7.6) — confirmation indépendante.** Correctif : §8/§7 alternative 2
(échelle ≈3 ou lookup cosinus).

**01-2 [P2][Confirmé][Héritage VectFox] — BM25 client-side : la TF est détruite par le tokenizer.** Preuve : `src/features/keyword-search/bm25-scorer.js:339-386`, `tokenize()` dédoublonne par défaut (`dedupe=true`). Or `indexDocuments` (L.505-528) tokenise
titre/tags/contenu sans `dedupe:false` : tout terme de contenu a tf ≡ 1 (seuls les doublons artificiels ×4 du field-boosting créent tf > 1). La saturation TF BM25+ (L.580-589) et la normalisation de longueur opèrent sur des comptes de termes uniques. Contraste
: l'encodeur sparse A3 fait correctement `dedupe:false` (`sparse-vector-encoder.js:57-68`). Impacte A1 (défaut EventBase Standard, `eventbase-search.js:29` → `'bm25'`) et A2. Blame LeviTheWeasel 2025-12. **Recoupe l'agent 10 (§7.3) — confirmation
indépendante.** Correctif : `dedupe:false` à l'indexation client.

**01-3 [P2][Confirmé][Mixte : Héritage KritBlade + pièces adaptation sam] — Échecs archives avalés et mis en cache de réutilisation.** Preuve : `eventbase-retrieval.js:389-418` — chaque échec d'embedding/recherche d'archive est logué (`log.error`) puis
`continueRun` avec fallback vide, sans aucun compteur remonté. Le workflow ne connaît pas l'échec (`eventbase-workflow.js:1385`, puis `hasFailedSearch` L.1439-1442 ne lit que le `debug` de la recherche live) : pas de toast « mémoire incomplète », et la
recherche incomplète est conservée par `keepSearch` pour un swipe dans les 5 min. Asymétrie avec les collections live d'autres chats, elles comptées (retrieval.js:758-762).

**01-4 [P2][Confirmé][Héritage VectFox] — Corpus-IDF : troncature silencieuse à 10 000 chunks + scan non annulable.** Preuve : `src/features/vector-backend/corpus-stats.js:58` (`FETCH_LIMIT = 10000`), L.193-205 (réponse parsée sans lire `hasMore`/`total`),
L.264-267 (`N = items.length` tronqué, y compris les chunks vides). Au-delà de 10 000 points, N/df/avgLen sont calculés sur un échantillon en ordre d'id arbitraire, sans avertissement. De plus `getCorpusStats(collectionId, settings)` (L.110) ne prend aucun
`signal` : fetch (L.184) et tokenisation non annulables par timed-run — le premier tour d'une session paie le scan complet (repli local seulement après coup via les catch appelants, `vector-api.js:934-946`, `hybrid-search.js:203-217`). Blame KritBlade
`203febeb`. **Recoupe l'agent 10 (§7.3 IDF corpus).**

**01-5 [P2][Confirmé][Héritage VectFox] — Standard sans plugin : coercition du poids cosinus calculée puis ignorée.** Preuve : le code calcule `effectiveCosine = 0` et `rerankWeights` redistribué (retrieval.js:671-684, commentaire d'intention L.662-670), mais
le scoring JS réel reconstruit `rawWeights` sans cette coercition (L.825-831) et l'utilise en L.867-872. Impact : avec des scores backend à 0, le boost ancre (+0,20 par défaut, L.105-109, non renormalisé) pèse environ 2,2× trop lourd relativement aux autres
signaux, et `debug.weights` rapporte de mauvais poids. Blame KritBlade `50a476ad`. **Recoupe l'agent 10 (§7.6).**

**01-6 [P2][Confirmé][Héritage VectFox] — Récence : bonus maximal pour tout événement « futur » ou cross-chat.** Preuve : `eventbase-retrieval.js:74-83`, `age = chatLength − source_window_end`, clampé ≥ 0. Un événement d'archive ou d'autre chat avec
`source_window_end > chatLength` obtient une récence de 1,0 systématiquement (archives scorées en JS sans distinction de frame, L.860-872 ; `_sortFrame` posé L.414-416 non consulté). À l'inverse, `source_window_end` absent → défaut 0 → bonus ≈ 0,03 sur une
longue conversation, quelle que soit la pertinence. Le chemin natif Qdrant diverge encore (`exp_decay` symétrique, builtin-qdrant.js:1110).

**01-7 [P2][Confirmé — absence][Héritage VectFox] — Aucun budget global de caractères/tokens à l'injection.** Preuve : `src/shared/eventbase-injection-core.js:7-8` l'assume (« No hard character budget ») : ni le bloc EventBase (top-K UI ≤ 32, formats
densetext/json détaillés sans borne par champ), ni Core Facts (≤ 30 events épinglés, `formatCoreFactsBlock` L.468-480 sans troncature), ni StoryArc (borne en lignes, pas en caractères, `story-arc-core.js:152-158`) n'ont de plafond. Seul le Summarizer a
`max_chars` (défaut 10 000, `summarizer-injection.js:540`), dont le premier bloc peut le dépasser (L.587) et les balises ne sont pas comptées. Scénario : top-K 32 + 30 Core Facts + récap 10k + bloc StoryArc sur un contexte déjà long → dépassement silencieux
côté hôte.

**01-8 [P3][Confirmé, impact partiel][Héritage VectFox] — A2 « hybride » client : rappel borné à l'ANN et fusion RRF réordonnée par constantes codées en dur.** Preuve : `src/features/vector-backend/hybrid-search.js:150` (`expandedTopK = min(topK*3, 100)`) et
L.193-225 : le BM25 ne score que les candidats ANN — un événement purement lexical hors ANN-100 reste invisible (limite documentée L.193-197, mais réelle). Puis `reciprocalRankFusion` (L.348-387) re-trie par un score synthétique maison (0,55 vecteur / 0,45
texte, saturation BM25 K=3, bonus double-signal 8 %, pénalités 0,55/0,6) au lieu de l'ordre RRF ; les réglages `hybrid_vector_weight`/`hybrid_text_weight` sont ignorés en branche RRF (appel L.231-234). Blame LeviTheWeasel 2025-12.

**01-9 [P3][Confirmé, impact partiel][Héritage VectFox] — Scores incomparables entre voies dans les déduplications.** Preuve : `dedupeEventsByIdentity` (retrieval.js:295-304) garde le plus grand `.score` alors que les échelles diffèrent selon la voie (cosinus,
score combiné A1 `vector-api.js:901-906`, score synthétique A2, formule native), y compris lors de la fusion archives (L.800). `_candidateSimScore` (L.427-429) préfère `.score` à `vectorScore` pour le seuil d'échappement 0,75 (L.471-477) : en A1/A2, un score
combiné/synthétique est comparé à 0,75, pas à une similarité. La normalisation BM25 par lot (`bm25-scorer.js:716-721`, maximum du batch) rend les scores d'un même événement dépendants de ses voisins de requête.

**01-10 [P3][Confirmé sur le builtin][Adaptation TauriTavern] — Rerank natif : événements à champs manquants disparaissent.** Preuve : `builtin-qdrant.js:1091-1096`, filtre `importance >= min` et `source_window_end < seuil` en Qdrant — un point sans ces champs
est exclu, alors que le chemin JS les conserve (retrieval.js:818 « missing importance → pass » ; L.504-505 `windowEnd ?? -1`). Des événements hérités sans `importance`/`source_window_end` sont donc injectés en A1/A2 mais pas en A3 natif.

**01-11 [P3][Suspect][Héritage VectFox] — Seuil de similarité du rerank lu sur une recherche dense seule.** Preuve : retrieval.js:186-205 + `keepRerankedEventsAtThreshold` (`eventbase-search.js:122-131`) : un événement entré par la jambe sparse mais hors des
64 premiers dense reçoit `vectorScore = 0` et est éliminé dès que `threshold > 0`, alors que le commentaire (L.183-185) présente la fenêtre comme « aussi large que la jambe similarité » du rerank (dense et sparse). Défaut 0 par défaut (`index.js:347`) : impact
seulement si l'utilisateur monte le seuil. Même tension côté plugin A3 (§7.5, `qdrant.js:982-985`).

**01-12 [P3][Suspect][Attribution incertaine] — Budget temps StoryArc sous-estimé quand merges d'entités sérialisent listing→pool.** Preuve : `src/shared/retrieval-budget.js:183-188` alloue `3×planner + 1×query` au-delà de la base. Or avec merges, les pools
attendent le listing (`story-arc-retrieval.js:334-338`) : chemin réel ≈ routeur ∥ pré-recherche, puis listing (1×query) + pool (1×query) séquentiels, puis pick + cut (2×planner). Si `queryTimeout > base + planner` (réglages extrêmes : planner 1 s, query 60 s),
la borne totale est inférieure au temps légitime somme des étapes — le tour perd la mémoire alors que chaque étape est dans son propre délai.

**01-13 [P3][Suspect][Ajout VectTauri probable, sam `b16b0f48`] — Trou résiduel de la clé de réutilisation swipe.** Preuve : `src/shared/eventbase-search-reuse.js:31-36` exclut tout réglage objet/array de la clé (dont les motifs Text Cleaning). Les textes
dérivés (`searchText`, `keywordQuery`) dans la clé couvrent l'essentiel ; mais les tours lus par planner/routeur sont nettoyés séparément (`agentic-retrieval.js:950`) alors que l'empreinte chat L.44-59 porte sur le texte brut : un changement de motif
n'affectant que des messages anciens (dans la profondeur planner, hors fenêtre `settings.query`) peut réutiliser des requêtes planifiées périmées. Risque faible, borné par le TTL de 5 min.

**01-14 [P3][Suspect][Mixte sam/KritBlade] — Summarizer : page partielle acceptée si plugin externe tronque.** Preuve : `summarizer-injection.js:448-457` retourne dès que la page contient ≥ N événements, sans exiger `!hasMore` (vérifié seulement à `windowStart
=== 0`). Écarté pour le builtin Tauri : `listItemsPage` marche toutes les pages quand `wanted = Infinity` (`builtin-qdrant.js:813-846`). Ne concerne qu'un transport plugin honorant `scrollLimit: 500` (L.413) comme une seule page.

**01-15 [P3][Suspect][Attribution incertaine] — Ghosting : profondeur WI en cache potentiellement périmée.** Preuve : `src/features/eventbase/summarizer-injection.js:83-97` : si le refresh échoue, l'ancien `_maxEntryScanDepth` est conservé silencieusement ;
une entrée WI nouvellement approfondie pourrait voir ses messages fantasmés hors prompt avant le scan WI. Le sens d'erreur reste conservateur pour les autres cas (plancher `keepRecent ≥ 1`, WI, voir L.315-324).

**01-16 [P3][Confirmé mineur][Attribution incertaine] — Ordre multi-conversations : en-tête promis faux.** Preuve : `src/shared/eventbase-injection-core.js:237-242` annonce un tri global par `message_order`, mais `_orderEventsForPresentation` (L.326-346)
groupe par conversation (ancres `real_world_date`, égalité = ordre de pertinence) ; les événements sans `source_window_end` partent en fin de frame (L.315-317). Trompeur pour le modèle en présence d'archives ou de cross-chat.

**01-17 [P3][Confirmé perf][Héritage VectFox] — Complexités quadratiques au fil du tour.** Preuves :

- dédoublonnage par paires avec reconstruction de `Set` à chaque comparaison (`retrieval.js:56-65`, boucle L.881-889) : O(candidats² × caractères) ;
- `pickVariedEvents` rescanne en O(seats × candidats) (`event-variety-core.js:40-51`) ;
- présence : regexp recompilée par nom et par texte (`story-arc-entity-core.js:128-129`, appelé depuis `eventbase-presence-core.js:48`) ;
- listing StoryArc complet (plafond 50 000, `story-arc-retrieval.js:41,147-153` — même troncature silencieuse potentielle, `isWholeListing` ne regarde pas `hasMore`).

Acceptables aux volumes par défaut, sensibles avec beaucoup de collections/pièces (chaque couple collection×texte×pièce lance une recherche topK×2).

### 4.6 Détail — appels LLM (B1 à B13)

**B1 [Critique coût][Confirmé][Héritage VectFox, amplifié par les défauts du fork] — Template d'extraction ré-envoyé en entier à chaque micro-fenêtre.** Preuve : 13 968 caractères mesurés (`buildExtractionPrompt('')`, `eventbase-schema.js:390-398`, soit ~3 492
tokens) × fenêtre par défaut de 2 messages (`index.js:295`) = ~175 k tokens d'entrée /100 messages avant tout contenu. Aucun `cache_control` explicite dans `src/` (grep : 0 occurrence hors le mot « ephemeral » d'un prompt) ; l'usage renvoyé est jeté par
l'appelant (`return reply.content`, `eventbase-extractor.js:205-207`) → coût invisible en UI interne. Amplifié par l'overlap si l'utilisateur l'active (même extrait dans plusieurs fenêtres, `step = size − overlap`, `eventbase-workflow.js:290`). **Recoupe la
note 09 (§8, coût template ~3 500 tok) — confirmation indépendante.** Correctif : §8 R3 (fenêtres adaptatives) + R4 (ledger).

**B2 [Élevée][Confirmé][Mixte] — Annulation inefficace des appels déjà partis.** La queue n'annule que l'attente (`call-queue.js:16-19,106-148`). Sites concernés :

- extraction manuelle (appel `extract(null)`, réponse jetée après paiement, `eventbase-workflow.js:651-665`) ;
- liens StoryArc (signal de queue seul, timeout 180 s, `story-arc-links.js:84-112`) ;
- clés LoreBase en masse (`call(null)`, `lorebase-connection.js:109-116`) ;
- Entity-Lore (`askTextOnLoreBase` sans signal, `lorebase-connection.js:130-133`) ;
- StoryState (ni queue ni signal, `story-state.js:293-305`) ;
- vecteurs LoreBase (insert sans signal, `lorebase-vectors.js:411`) ;
- tests de connexion (annexe §14, site 21).

**B3 [Élevée][Confirmé mécanisme / Suspect runtime][Adaptation profil ST] — Signal profil dépendant de ST.** VectFox passe `ownRequestSignal(timeout+caller+marqueur)` à `ConnectionManagerRequestService.sendRequest` via `custom.signal`
(`sillytavern/connection-profiles.js:196-205`) ; le marqueur PublicAPI est une propriété non-énumérable sur cet objet signal (`public-api-core.js:202-214`). Si une version ST wrappe/remplace le signal (le check dev le détecte dans les sources ST, pas au
runtime — et ce check est en SKIP ici, §5), conséquences : (a) marqueur perdu → tracker externe aveugle ; (b) si ST ignore le signal, timeout/annulation VectFox perdus alors que `settleWithinRun` abandonne l'attente côté UI (`timed-run.js:427-451`) →
génération serveur potentiellement facturée en arrière-plan. Aucun fallback runtime (pas de détection « réponse après annulation » comptabilisée).

**B4 [Élevée][Confirmé][Mixte] — Tempête de retries embeddings insert.** Empilement : workflow ×3 (`eventbase-workflow.js:763-807`) × `retry()` ×4 (`vector-api.js:356-390`, attente non annulable `retry.js:47-48`) × hedge jusqu'à 4 en parallèle
(`vector-api.js:198-353,487-521`) = jusqu'à ~48 POST d'embedding par batch en panne fournisseur. Borné en pratique par hedge-fatal/config/rate-limit, mais le chemin « échecs rapides <15 s » reste multiplicatif. Les hedges perdants sont avortés côté navigateur
mais le serveur peut finir d'embedder/écrire — le code le reconnaît :155-162. **Recoupe M11 (§4.7) et §8 R11 — même empilement vu par trois agents.**

**B5 [Élevée][Confirmé][Héritage VectFox] — Aucun circuit-breaker sur échecs persistants par réponse.** Planner/router/pick/Jev/StoryState : chaque réponse rejoue l'appel (timeout 30 s inclus dans le budget d'attente) alors que les toasts sont dédupliqués :
failure invalid-model → popup sticky mais appel retenté (`agentic-retrieval.js:713-732`) ; StoryState en échec → `pendingWindows` jamais soldé, retenté au run suivant (`story-state.js:637-642`) ; fenêtres d'extraction unfinished → 1 essai/run autosync
indéfiniment (`eventbase-workflow.js:819-824`). Seule exception : l'extraction en `model_config` fait pauser l'autosync (`eventbase-chat-sync.js:171-175`).

**B6 [Élevée][Confirmé][Mixte] — Travail spéculatif/doublé par réponse.** (a) StoryArc : recette (listing + pool embeddings/searches) lancée avant la réponse du routeur (`agentic-retrieval.js:123-127`), jetée si routeur en échec ou inconnu. (b) Routeur payé
pour tout tour ordinaire (garde = message vide seul) (`agentic-retrieval.js:586`). (c) Planner payé avant vérification des collections/requêtes valides (`agentic-retrieval.js:391-405`). (d) Retrieval native-rerank : search de similarité supplémentaire si
`threshold>0` (`eventbase-retrieval.js:186-205`) et, en mode compare, double search JS parallèle :174-181. (e) `keywordQuery` sous-ensemble de `searchText`, mais dédup seulement exacte sur les chaînes entières :719-723 → double embedding du dernier message
utilisateur.

**B7 [Moyenne][Confirmé][Héritage VectFox] — Entity-Lore : méga-prompts et relectures totales.** Slice unique jusqu'à 30 000 tokens avant notes (`entity-lore-core.js:48`) ; notes séquentielles par slice, sans parallélisme (`entity-lore.js:1037-1042`) ; rewrite
= tout l'historique perso ré-envoyé, aucun cache de notes :1004-1007 ; name-check : deuxième ask répétant les titres :839-845 ; aval : clés possiblement doublées (site 18, §14). Déclenché automatiquement après chaque run EventBase avec événements (max 5/run,
mais `isRunAgain` enchaîne) :190-199,494-497.

**B8 [Moyenne][Confirmé][Héritage VectFox] — LoreBase High : TOC non bornée + pas de préfiltre, aucune réutilisation.** Contrairement à Jev (pool de 100), High envoie titre+clés+description de toutes les entrées ready à chaque réponse
(`lorebase-pick-core.js:94-98`), scène de 6 messages non capée (`lorebase-scene-core.js:19-34`). Swipe/regenerate repaient le pick complet (pas d'équivalent search-reuse) (`lorebase-reply-core.js:295-323`). Clés : 3 asks identiques sans feedback d'erreur au
modèle, cap 11 000 tok/ask (`lorebase-keys.js:178-192`).

**B9 [Moyenne][Confirmé][Ajout VectTauri] — StoryState rebuild all-or-nothing + comptabilité fausse.** Aucun checkpoint : la reprise = tout repayer (site 4, §14). Appels rapportés comme `eventBase` (`story-state.js:295`) → les trackers PublicAPI surestiment
EventBase et ne voient pas StoryState. Lock/édition pendant l'appel = résultat payé jeté (contrôle après appel) :422-429,567-572.

**B10 [Moyenne][Confirmé][Mixte] — Previews/API/tester hors mémoïsation.** `dryRun` exclut le search-reuse (`eventbase-workflow.js:1367`) → `/vf-search`, Query Tester, `searchEventBaseAsReply` (API publique) repaient planner/router + embeddings à chaque
invocation, même identiques (`eventbase-reply.js:73-87`). Le « Try » LoreBase repaie Jev/pick à chaque clic (`lorebase-reply.js:432-446`) — voulu, mais sans cache ni garde anti-double-clic coûteux.

**B11 [Moyenne][Confirmé][Héritage VectFox] — Rate-limit génération désactivé par défaut et contournable.** `generation_rate_limit_calls: 0` (`index.js:151-152`) → queue modèle sans borne (`model-call-queue.js:50-55`) ; concurrence réelle caller-dépendante
(extraction ≤8, liens ≤8, clés ≤8, Entity 3, EventBase+LoreBase en parallèle sur la même connexion, `lorebase-reply.js:462-472`) → 429 fournisseur → retries B4. Les embeddings de requête ne passent pas par la queue embedding rate-limitée des inserts
(`vector-api.js:695-746` vs :553-556).

**B12 [Moyenne][Confirmé][Mixte] — Observabilité des coûts trouée.** Les embeddings ne sont jamais rapportés dans `vectfox_llm_call_finished` (seuls chat + Jev `prompt_tokens`, Jev `completion/total=null`, `lorebase-jev.js:95-98`) ; usage jeté par
extraction/StoryState/liens (sites 1/3/11) ; seul le planner logge l'usage réel (`agentic-retrieval.js:369-384`) ; le pick High ne garde que prompt/cached pour tester (`lorebase-reply-core.js:299-301`). Côté UI : toast unfinished autosync 1×/chat jusqu'au
succès (`eventbase-chat-sync.js:192-197`), échecs StoryState auto = warn console seul (`eventbase-workflow.js:531-533`), prix OpenRouter sans cache/timeout (site 24). Le listener lui-même avale ses exceptions en warn (`llm-call-report.js:119-126`).

**B13 [Faible][Confirmé][Mixte] — Petits gaspillages et gardes à trous.**

- Garde « excerpt vide » de l'extraction aveugle aux lignes `Speaker:` (texte vide mais ligne non vide) (`eventbase-extractor.js:399-425`, filtré en amont par `storyMessages`, risque résiduel) ;
- événements générés puis filtrés par importance (tokens de sortie perdus, site 2) ;
- search-reuse = 1 seul slot de 5 min, clé sur les réglages scalaires seulement (objets exclus → réutilisation potentiellement périmée après changement de motifs) (`eventbase-search-reuse.js:19-36`) — recoupement 01-13 ;
- cache embedding de 256 entrées/session seulement, échecs non négativement cachés (ré-essayés chaque tour) (`embedding-cache.js:29,96-99`) ;
- embedding builtin WebView sans timeout propre (signal seulement si l'appelant en donne un) (`builtin-embedding.js:79-88`) ;
- wording « insert failed after 3 retries » pour 3 tentatives totales (`eventbase-workflow.js:803-806`).

> **Encadré — Verdict §4.5-4.6.** Aucun bug P0 inconditionnel en régime courant. Les P1 sont conditionnels (split-brain M1, perte d'import M4/M8, panne B4/B11) ou de coût (B1). Les défauts de sémantique 01-1/01-2/01-5 sont les plus importants parce qu'ils sont
> actifs par défaut et silencieux.

### 4.7 Détail — backends, transport, données (M1-M11, F1-F7)

> Note de méthode de la source 03 : « Aucun bug critique inconditionnel avéré ; plusieurs majeurs conditionnels. »

**M1 [Majeur][Confirmé][Adaptation TauriTavern] — Changement de serveur Qdrant sans reset : split-brain.** Les inputs host/port/URL (`src/features/settings-panel/settings-panel.js:1065-1088`) sauvegardent sans `resetBackendHealth()`, contrairement au toggle
cloud (`:1046-1052`). Le registre rend l'instance cachée « saine » sans ré-`initialize` (`src/features/vector-backend/backend-registry.js:276-305,325-326`) ; le transport builtin garde son `baseUrl` global (`builtin-qdrant.js:39-40,427-434`). Scénario :
corriger l'URL → inserts/queries continuent sur l'ancien Qdrant, collections divergentes entre les deux serveurs. Aggravant : le cache sentinel du tokenizer-lock est clé par nom de collection sans URL (`tokenizer-lock.js:22,33-49`, invalidé seulement au purge
`qdrant.js:662`).

**M2 [Majeur][Confirmé][Adaptation TauriTavern] — Sentinel tokenizer mono-point en multitenancy.** Le sentinel CJK est un point unique sans tenant (`builtin-qdrant.js:511-527`), posé au premier insert (`:674-685`), et les purges filtrées l'excluent (must_not
`type=_vecttauri_meta`, `:627,1493-1514`). En multitenancy, purger une collection puis la re-vectoriser avec un autre tokenizer CJK échoue à vie avec « Delete and re-vectorize » alors que la suppression a eu lieu ; le premier tenant fige aussi le mode pour
tout `vecttauri_main`. En collections séparées, la purge supprime le sentinel : OK.

**M3 [Majeur][Confirmé][Adaptation TauriTavern] — Changement de modèle d'embedding à dimension égale : vecteurs périmés silencieux.** Standard builtin : `handleQuery` score les vecteurs stockés en cosinus sans comparer modèle/source
(`builtin-similharity.js:473-485,531-543`, registre modèle jamais relu `:260-269`). Qdrant : le payload porte `embeddingModel` (`builtin-qdrant.js:708-709`) mais `queryCollection` ne le filtre pas (`:878-903`). Seul LoreBase compare
(`lorebase-vectors-core.js:120-146`). Scénario : modèle A→B de même dimension → scores absurdes injectés en mémoire, l'AutoSync ne ré-extrait pas (tip déjà marqué). Dimension différente : Qdrant protégé (`builtin-qdrant.js:480-482`, `qdrant.js:96-101`) ;
Standard natif partitionne par modèle → requête sur collection vide silencieuse (`standard.js:524-528`).

**M4 [Majeur][Confirmé][Mixte] — Import « overwrite » destructif avant insertion, non atomique.** Purge de l'existant avant insert (`collection-export.js:620-628`) ; un échec réseau mi-lot laisse une collection partielle sans restauration (seul l'arrêt
utilisateur purge le partiel, `:746-762`). L'insert direct backend contourne retry/hedge de `vector-api.js` (timeout unique par lot de 100, `:425-452`). La validation H-3 (`:572-590`, non-fini/dim interne) ne couvre pas ce risque.

**M5 [Moyen][Confirmé] — Export tronqué silencieusement à 50 000 chunks.** `collection-export.js:98`, `limit: 50000` ; les stats comptent le retour, pas la collection — perte de données d'export sans avertissement.

**M6 [Moyen][Confirmé][Ajout probable] — `madeForNewChat` jamais réinitialisé : métadonnées/locks zombies.** Posé en `new-chat-auto-sync.js:25`, jamais effacé (2 occurrences dans `src/`). Il exempte du cleanup d'orphelins (`collection-metadata.js:303`) et de
l'élagage discovery (`collection-loader.js:682,924-926`) : une collection supprimée côté backend garde métadonnées + `chat_lock_index` à vie.

**M7 [Moyen][Confirmé][Adaptation TauriTavern] — Store builtin : cache négatif permanent + non-persistance du registre global.** `ttStoreOrFallback` garde une résolution `null` pour toute la session (`builtin-store.js:75-81`, reset = hook de test `:94-98`) :
une résolution TT manquée au chargement → chunkmeta en fallback settings alors qu'ils sont en store TT au prochain chargement. Les `global*` (`:297-331`) mutent `extension_settings` sans `saveSettingsDebounced` (contrairement à `registerCollection`,
`collection-loader.js:150-152`) : crash avant sauvegarde → registre builtin perdu, vecteurs présents mais invisibles car `/collections` ne liste que le registre (`builtin-similharity.js:775-815`). **Recoupe R4 (§4.8).**

**M8 [Moyen, P1 données][Confirmé][Héritage/Adaptation] — Fallback discovery : un 500 transitoire peut élaguer une collection Standard.** `getSavedHashes` rend `[]` sur 500/404 (`standard.js:200-202,222-227`) ; `probeCollection` conclut `exists:false,
unreachable:false` (`collection-loader.js:856-872`) → désinscription (`:927-931`), puis `cleanupOrphanedMeta` supprime locks/métadonnées. Le garde-fou « zéro collection » (`collection-metadata.js:314-317`) ne protège pas les listes partielles.

**M9 [Moyen][Confirmé][Adaptation TauriTavern] — Payload Qdrant incohérent à l'écriture.** `insertVectorsInTurn` étale `...metadata` puis impose `type:'chat'`, `sourceId:'unknown'` faute de `body.filters` (`builtin-qdrant.js:701-717`), or
`QdrantBackend.insertVectorItems` n'envoie aucun `filters` (`qdrant.js:382-413`). Tous les points EventBase/LoreBase portent donc de faux `type`/`sourceId` (impact limité : les filtres internes utilisent `content_type`, avec mapping legacy
`sourceId→content_type` `:595-603`).

**M10 [Moyen][Confirmé][Adaptation] — Toggle multitenancy instantané sans migration ni avertissement.** `settings-panel.js:1112-1118`, routage `qdrant-target.js:64-69` : basculer rend les collections existantes invisibles (0 résultat) tant que la
re-vectorisation n'est pas faite.

**M11 [Moyen][Confirmé][Adaptation] — Amplification de retries réseau.** `request()` Qdrant retente 3× les erreurs réseau/429/5xx (`builtin-qdrant.js:221,265-289`) × retry vector-api × hedge 4 tentatives (`vector-api.js:198-353,503-548`) : jusqu'à ~48
tentatives HTTP par lot, handlers hedge continuant en arrière-plan après rejet du caller (`endedByAbort`, `builtin-similharity.js:1132-1139`) — idempotent (upsert par point-id) mais charge latente. **Recoupe B4 et F1.**

**F1 [Faible][Confirmé] — Purge Standard builtin : échec natif masqué en succès.** `builtin-similharity.js:656-674`, `ok` + warning : vecteurs natifs orphelins invisibles (fuite redb), slots topK gaspillés à la recréation (jointure par hash `:567-568` protège
l'exactitude).

**F2 [Faible][Confirmé latent] — `ensureCollection` ne réconcilie pas la config sparse.** Seule la dimension est vérifiée (`builtin-qdrant.js:473-495,698-700`) : insert sans `nativeSparse` sur collection sparse (ou inverse) rejeté par Qdrant ; non déclenché
par les appelants internes actuels.

**F3 [Faible][Confirmé] — Version requise Similharity jamais relue si le manifest échoue au seul probe.** `similharity-plugin.js:58-70,112-127` → `similharityStanding().isCurrent` faux à vie, purge multitenancy refusée avec le message « needs Similharity null…
» (`qdrant.js:633-637`).

**F4 [Faible][Confirmé][Héritage VectFox] — Collisions sparse FNV-1a 32-bit surestimées « négligeables ».** `sparse-vector-encoder.js:12-13,29-36` : ~25 % de collision dès 50k tokens uniques — dégradation BM25 silencieuse, pas de perte. **Recoupe l'agent 10
(§7.4) : ~0,29 collision attendue à 50k, l'argument du commentaire est faux à 50k.**

**F5 [Faible][Confirmé latent] — Transport Request-object cassé.** `builtin-transport.js:14-25` reconnaît l'URL d'un `Request` mais ne transmet que `init` (`:34-36`) → corps/signal perdus ; aucun appelant interne (latent, extensions tierces). **Même site que
S5.**

**F6 [Faible][Confirmé latent] — Delete/update Qdrant sans scope tenant.** Sélecteur par point-id hash (`builtin-qdrant.js:946-949,962-964`) qui rate les points UUID (`tenantPointId`) ; les appelants internes envoient toujours les filtres (`qdrant.js:458-465`)
— risque limité aux appelants directs.

**F7 [Faible][Confirmé, 5 sous-cas] — Migrations.**

- (a) pushes forcés écrasant prompt d'extraction custom et compteurs sur toute install n'ayant pas `forced_setting_values_applied` (`settings-migration-forced-values.js:26-39,53-73` ; `index.js:643-648`) — destructif documenté, sans backup ;
- (b) `migration_eventbase_progress` supprime les stores même pour les chats écartés (`:96-97,126-127`) — mitigé par le fallback « fenêtre la plus lue stockée » ;
- (c) clés génériques ChunkBase (`insert`, `score_threshold`, `top_k` — `settings-migration-chunkbase-settings.js:22-25`) ;
- (d) `migrateLegacyApiKeys` supprime le plaintext même si l'écriture secret échoue (`api-keys.js:284,364`, toast `:438-448`) — tradeoff sécurité documenté ;
- (e) préfixe migration `vecttauri_collection_enabled_` vs ancien `vectfox_…` du commentaire (`collection-metadata.js:246,260-261`) — migration possiblement morte.

### 4.8 Détail résumé — sécurité, qualité, robustesse (S1-S15, Q1-Q8, R1-R9)

Le détail intégral de chaque finding S/Q/R, avec preuve et exploitabilité, est dans la note 04. Le tableau maître §4.4 en donne le résumé opposable. Les points ci-dessous sont les verdicts que le rapport retient, sans omettre aucun identifiant.

**Sécurité — ce qui doit être corrigé en premier.**

- **S1** est le seul finding de sécurité à vecteur distant (code tiers exécuté dans la page). Le correctif existe déjà dans le même fichier pour le mode TW vendorisé.
- **S2+S3+S4** forment une seule famille : les clés en clair dans le WebView. Le design est assumé et documenté (`builtin-credentials.js:5-8`), mais tout JS de la page peut lire le store. Le chiffrement hôte au repos est **non vérifié** depuis ce dépôt.
- **S6+S7** forment la famille Public API : le modèle de menace honnête est multi-extension même page. La Public API n'ouvre pas une frontière hermétique (SillyTavern non plus), mais elle ouvre la confidentialité des données dérivées et le coût sans question (`search`).
- **S8** reste **suspect** tant que le comportement de `toastr` hôte n'est pas vérifié. Le contrepoint est confirmé : les builders GUI-DNA échappent systématiquement, aucun sink `innerHTML` brut sur texte de chat/personnage/LLM n'a été trouvé.
- **S12, S11, S13, S14, S15** sont des auto-DoS ou des corruptions par fichier partagé, après confirmation explicite de l'utilisateur. Faible, mais corrigeables à faible coût.

**Qualité — ce qui est un risque de processus, pas un bug runtime.**

- **Q1+Q2+Q6** sont le trio processus : fichiers géants, gates hôte en SKIP, pas de CI ni de seuils. Aucun ne casse l'exécution aujourd'hui ; tous trois dégradent la preuve apportée par un `npm test` vert (§5).
- **Q3+Q4+Q5+Q7+Q8** sont des dettes bornées et nommées, dont trois zones sensibles déjà couvertes par S9/S11/S12.

**Robustesse — ce qui peut tuer silencieusement une fonctionnalité.**

- **R1** (init monolithique) est le finding robustesse principal : une exception cosmétique peut empêcher `vectfox_ready` et la Public API à vie.
- **R3+R4** dégradent les capacités TauriTavern de façon croisée et silencieuse.
- **R2, R5, R6, R7, R8, R9** sont des durcissements à faible coût, dont la plupart réutilisent un pattern déjà présent dans le code.

### 4.9 Faux positifs écartés et points sains vérifiés

**Faux positifs écartés après vérification (note 01) :**

- **Plafond `eventbase_max_search_pieces` (défaut 4)** : pas silencieux — `log.lifecycle` annonce le nombre de pièces écartées (`retrieval.js:354-362`) ; cap 1 = première pièce, documenté et testé.
- **Réutilisation après purge/import** : couverte — `clearStateOfDeletedOrImportedCollection` → `invalidateStoryEventsCache` → `forgetReusableSearch` (`story-arc-events-cache.js:70-72`, `eventbase-store.js:1187-1189`).
- **Off-by-one fenêtre de dédup** : distance < gap supprimée, ≥ gap conservée — conforme à la doc (retrieval.js:469) ; `gap=0` désactive bien pour les événements datés.
- **Seuil de troncature corpus sur chemin import** : `insertChunksWithVectors` invalide explicitement le cache corpus (`collection-export.js:454-464`).
- **Erreurs avalées du rerank natif** : fallback logué en `warn` une seule fois au plus haut niveau (`hybrid-search.js:103-113`, retrieval.js:241-244) et aucun fallback après `signal.aborted`.

**Ce qui est sain (notes 01, 03, 04 — à ne pas régresser) :**

- timed runs stricts, publication gardée, aucune requête après fin de run ;
- réutilisation swipe complète hors trou 01-13, TTL 5 min, époque anti-course ;
- intercepteur qui vide les blocs avant tout retour anticipé ;
- déduplication en couches (identité, similarité, contexte récent, Core Facts) ;
- ghosting conservateur avec planchers et préservation de préfixe pour le cache ;
- présentation : rangs estampillés avant tri chronologique, marques `changed_since`/`not_present` alignées par index ;
- sparse A3 à vraie TF, verrou tokenizer à l'ingestion ;
- write-order builtin sérialisé par collection, `overtake` sur delete/edit/purge, hedge Standard neutralisé par `CallQueue` + abort (`standard.js:258-265`) ;
- retries idempotents (upserts par point-id déterministe, `point-ids.js:41-47`) ; `invalid_model_config`/rate-limit court-circuitent hedge+retry (`vector-api.js:302-307,361-388`) ;
- gardes anti-perte : refus « zéro collection », conservation des entrées qdrant non vérifiées, dimension Qdrant vérifiée avec message actionnable, unicité hash par lot EventBase, fork refusant vecteurs manquants/modèle divergent, rename chat migrant les locks avec fallback documenté ;
- migrations renommage copie-avant-suppression, non-écrasement, idempotence ;
- transport : `redirect:'error'`, fallback Tauri sans redirection, headers validés, clés jamais logguées, padding probe Similharity anti-course ;
- hygiène des clés côté SillyTavern (aucun champ dans les défauts, testé), rédaction `readErrorBody`, consentement Public API groupé avec focus sur le refus, dialogues destructifs centrés sur Cancel/Deny ;
- qualité statique : depcruise/knip/eslint/jscpd verts intégrés à `npm test`, façade hôte mono-couche, modules purs `-core.js` largement testés ;
- `redirect:'error'` + refus de suivre via fetch natif Tauri `maxRedirections: 0`.

> **Encadré — Verdict de la section 4.** 80 findings tracés, aucun omis. Aucun P0 inconditionnel. Les priorités ne sont pas des correctifs cosmétiques : ce sont 01-1, 01-2, 01-5 (sémantique des scores, actifs par défaut), M1/M8 (données, conditionnels), B1
> (coût, §8) et Q2 (preuve, §5).

## 5. Tests

### 5.1 Exécutions réelles du 12 décembre 2026 (15:11-15:15)

Tous les chiffres ci-dessous viennent de sorties réelles, conservées dans `/tmp/opencode/*.log` pendant l'audit de la note 06. Aucun code ni test n'a été modifié. Les artefacts générés (`coverage/`, `test-results/`) ont été supprimés après lecture.

**Versions installées constatées :**

| Outil | Version installée | `package.json` |
|---|---|---|
| node | v24.12.0 | — |
| npm | 11.6.2 | — |
| vitest | 4.1.12 | ^4.1.10 |
| @vitest/coverage-v8 | 4.1.12 | ^4.1.10 |
| eslint | 9.39.5 | ^9.39.5 |
| knip | 6.44.1 | ^6.41.0 |
| jscpd | 5.4.2 | ^5.4.0 |
| dependency-cruiser | 18.7.1 | ^18.7.1 |
| @playwright/test | 1.60.0 | ^1.60.0 |
| jsdom | 27.0.1 | ^27.0.1 |

Configuration : `vitest.config.js` inclut `tests/**/*.test.js`, environnement `node`, timeouts 10 s, couverture v8 sur `src/**/*.js`. Playwright : `testDir: ./tests`, `workers: 1`, `headless: false`, timeout 90 s.

Pipeline `npm test` (`package.json`) :

```
eslint . && knip && knip --production && check:duplicates && check:imports
&& check:profile-request-signal && vitest run
```

**Attention :** dans cet environnement, deux des six gates sortent en SKIP avec exit 0. Un `npm test` vert ici ne prouve donc pas ces deux checks. **Recoupe le finding Q2 (§4.4) — même constat vu par les agents 04 et 06.**

### 5.2 Résultats bruts, gate par gate

**Vitest complet — VERT, 0 échec :**

```
Test Files  306 passed | 1 skipped (307)
     Tests  4733 passed | 6 skipped (4739)
Start at    15:11:55
Duration    22.49s (transform 20.80s, setup 0ms, import 57.33s, tests 74.62s, environment 18.56s)
```

- Exit 0, durée mur environ 23 s.
- **Liste des échecs : aucune (0 failed).**
- Les 6 tests sautés sont dans `tests/gui-dna-sync.test.js` (fichier entier sauté, `describe.skipIf(!sourceAvailable)`) : le repo source `../mvu-helper` n'existe pas sur cette machine (`tools/sync-gui-dna.mjs` lit `../mvu-helper/src/features/settings-panel/`).
- Bruit stderr attendu (pas des échecs) : `tests/vector-query-routing.test.js` logue les fallbacks testés `[Qdrant timing] hybridQuery FAILED … HTTP 500` et `[HybridSearch] Native hybrid failed, falling back…`.
- **Aucun flaky observé** : le run avec couverture redonne exactement les mêmes totaux (4733 passés / 6 sautés / 0 échec).

**ESLint — VERT.** Exit 0, aucune sortie d'erreur. Config : `no-undef` + `no-unused-vars` stricts, `no-empty` sans catch vide, globals navigateur/ST déclarés.

**Knip et knip --production — VERTS.** Exit 0, sortie vide pour les deux. Périmètre (`knip.jsonc`) : entry `index.js!` + 2 entrées vendor ; ignores : `tests/bm25-test.js`, `src/shared/gui-dna/gui-dna-core.js` ; imports SillyTavern hors-repo ignorés.

**Duplication (jscpd + baseline) — VERT, 16 clones tolérés :**

```
Duplications detection: Found 16 exact clones with 225(0.29%) duplicated lines in 295 (1 formats) files.
```

Gate `--baseline .jscpd-baseline.json --fail-on-new-clones` : seuls les clones **nouveaux** font échouer. Détail : 225 lignes = 0,29 %, 1421 tokens = 0,36 %. Plus gros blocs internes à `png-export.js` (3 clones de 19-22 lignes), `qdrant.js`, `standard.js`,
`bm25-scorer.js`, `text-cleaning.js`, `eventbase-workflow.js`, plus 2 clones inter-fichiers (migrations settings entre elles, `collection-export.js` ↔ `vector-api.js`). **Recoupe Q3 (§4.4) : baseline périmée, clone `settings-panel.js` = S9.**

**Imports — VERT dont un sous-check SKIP silencieux :**

- `check:import-graph` (depcruise) : `✔ no dependency violations found (345 modules, 1456 dependencies cruised)` ;
- `check:named-exports` : `OK: 330 modules, 1466 in-repo imports; every file and name found`, avec **1 note** non bloquante : `src/features/settings-panel/settings-panel.js:1726 names from ../vecttauri/index.js not checked: the code uses the module in a way they cannot be read from` ;
- `check:host-imports` : `[host-imports] SKIP: no SillyTavern checkout available` — **exit 0 sans rien vérifier**.

Cause vérifiée dans `tools/sillytavern-folder.mjs` : les dossiers candidats sont codés en dur (`H:\Apps\SillyTavern-Launcher\SillyTavern`, `C:\Derek\Github\Dev\misc\SillyTavern`, `/Users/goten/Github/Dev/SillyTavern`) ou `ST_ROOT`. Aucun chemin Linux par
défaut, aucun checkout SillyTavern sur cette machine. Le check est appelé avec `{ optional: true }` : sans ST, SKIP et exit 0. C'est un trou de portabilité : sur Linux, la gate ne tourne jamais sauf si `ST_ROOT=...` est passé explicitement.

**Profile request signal — VERT en SKIP.** Exit 0 : `[profile-request-signal] SKIP: no SillyTavern checkout available` (même finder, même mode optionnel). Ce check — le signal `custom.signal` doit arriver tel quel jusqu'au `fetch` dans `st-context.js` /
`shared.js` / `custom-request.js` de SillyTavern — n'a donc **pas été exercé du tout** ici. C'est exactement le maillon manquant de B3 (§4.6).

**Playwright — listable, non exécutable ici.**

- `--list` : exit 0, **17 tests dans 1 fichier** (`tests/Eventbase-test.spec.js` : TEST 000, 002, 003, 004, 006, 007, 008, 009, 012, 013, 014, 015, 016, 017, 019, 023, 024), avec `[setup] baseURL overridden → http://localhost:8000` (le spec force `TEST_TARGET_URL = 'http://localhost:8000'`, qui écrase le `baseURL` de config `http://100.102.50.77:7598`).
- Exécution réelle (`--grep "TEST 000"`, timeout 40 s) : **échec immédiat** — `browserType.launch: Executable doesn't exist at /home/sam/.cache/ms-playwright/chromium-1223/chrome-linux64/chrome`.
- Aucun navigateur Playwright installé, aucun SillyTavern joignable (`curl localhost:8000` et `curl 100.102.50.77:7598` → code 000).
- **L'E2E n'est pas exécutable sur cette machine en l'état** : il faudrait `npx playwright install`, un SillyTavern déployé servant VectFox, un login (`.playwright show-auth.json` ou manuel), le tout en mode `headed`.

### 5.3 Couverture

Run avec couverture (`npx vitest run --coverage`, ~25 s), mêmes résultats de tests qu'en §5.2, durée vitest 24,84 s :

```
All files   Stmts 69.97%  Branch 62.78%  Funcs 71.77%  Lines 80.98%
Statements : 69.97% (22342/31930)   Branches : 62.78% (15384/24504)
Functions  : 71.77% (4852/6760)     Lines    : 80.98% (19024/23491)
```

Le `% Functions` global est plombé par le vendor (hors périmètre réel) : en excluant `src/vendor/` (recalculé depuis `coverage/lcov.info`), **ligne = 82,27 % (19021/23121), fonctions = 88,95 % (4852/5455), sur 328 fichiers**. À titre de comparaison,
`src/vendor/force-graph-1.52.0.min.js` affiche 0/1265 fonctions et `jieba_rs_wasm.js` 0 %.

**Couverture lignes par dossier (`src/`, hors vendor, recalcul lcov) :**

| Dossier | Lignes | Fonctions |
|---|---|---|
| src/index.js | 68,1 % (96/141) | 23,1 % (3/13) |
| src/app | 88,9 % (169/190) | 78,0 % (32/41) |
| features/settings-panel | **55,2 % (1232/2232)** | 68,7 % |
| features/collections | 65,1 % (859/1320) | 75,3 % |
| features/database-browser | 65,3 % (980/1500) | 73,2 % |
| features/keyword-search | 69,9 % (325/465) | 72,1 % |
| features/diagnostics | 70,7 % (557/788) | 83,3 % |
| features/eventbase | 84,3 % (4520/5360) | 89,4 % |
| features/vector-backend | 84,6 % (3119/3686) | 92,5 % |
| features/vecttauri | 89,7 % (314/350) | 93,3 % |
| features/text-cleaning | 90,3 % (270/299) | 96,0 % |
| src/shared | 93,2 % (1350/1448) | 95,1 % |
| src/sillytavern | 94,1 % (318/338) | 95,2 % |
| features/llm-provider | 96,3 % (366/380) | 100 % |
| features/embedding | 97,5 % (153/157) | 91,7 % |
| features/lorebase | 98,1 % (2742/2796) | 98,6 % |
| features/entity-lore | 98,3 % (852/867) | 99,7 % |
| features/reply-lore | 98,5 % (64/65) | 100 % |
| features/public-api | 99,4 % (664/668) | 99,5 % |
| features/slash-commands | 100 % (71/71) | 100 % |

**Fichiers à 0 % (hors vendor) — le vrai angle mort :**

| Fichier | Lignes | Fonctions |
|---|---|---|
| `src/features/settings-panel/settings-panel.js` | **0/962** | **0/146** |
| `src/features/eventbase/story-arc-web.js` | 0/390 | 0/76 |
| `src/features/database-browser/size-inspector.js` | 0/83 | 0/19 |
| `src/features/diagnostics/configuration-checks.js` | 0/32 | 0/5 |
| `src/features/lorebase/lorebase-vector-size.js` | 0/13 | 0/3 |
| `src/features/collections/retired-content-collections.js` | 0/13 | 0/2 |
| `src/shared/pick-files.js` | 0/8 | 0/4 |
| `src/features/diagnostics/query-tester.js` | 0/4 | 0/1 |
| `src/features/text-cleaning/index.js` | 0/2 | 0/1 |
| `src/features/settings-panel/drawer-launcher-markup.js` | 0/1 | 0/1 |
| `src/sillytavern/vecttauri-popup.js` | 0/1 | 0/1 |

Presque à 0 % : `png-export.js` 1,1 % lignes (3/274, 0/28 fonctions), `builtin-transport.js` 12,5 % (2/16), `diagnostics/production-tests.js` 17,1 % (20/117), `llm-config-validation.js` 29,4 % (5/17).

**Architecture « core/glue » constatée :** presque tous les `*-core.js` sont à ~100 % lignes (45 fichiers `tests/*-core.test.js`, chaque `-core` couvert à 97-100 %). Le déficit est concentré dans le **glue** non-`-core` : `settings-panel.js` (jamais chargé par
vitest — compensé seulement par eslint/knip/depcruise pour les noms, et par TEST 000 E2E pour le chargement, inaccessible ici), `story-arc-web.js` (logique dans `story-arc-web-core.js` à 100 %, rendu web à 0 %), `database-browser.js` 50,8 % lignes (395/777).

### 5.4 Zones non testées et trous ciblés

**Retrieval.** `eventbase-retrieval.js` 76,5 % lignes (218/285, branches 66,66 %), `agentic-retrieval.js` 87,0 % (255/293). Il existe 6 fichiers `tests/*retrieval*`, mais des blocs entiers restent non couverts (lcov : lignes 525-567, 686, 701-703… de
`eventbase-retrieval.js`). Le scoring natif Qdrant vs repli JS n'est vérifié en réel qu'en E2E (TEST 003/007), non exécutable ici.

**Extraction LLM.** `eventbase-extractor.js` 86,8 % lignes (131/151), `llm-provider-call.js` 99,5 % (192/193) — **mais les tests remplacent le réseau** (`tests/chat-consumers-on-profile.test.js` : « Only the network call is replaced »). Le vrai round-trip
provider n'existe qu'en E2E (TEST 024 `postChatCompletion`), non exécutable ici. `llm-config-validation.js` n'est testé que sur la branche « profil de connexion » (3 assertions) : branches OpenRouter/vLLM/provider inconnu non exercées (29,4 %).

**Backends.** Le builtin est le mieux couvert (`builtin-qdrant.js` 89,9 % lignes 842/937, `builtin-similharity.js` 93,7 %, avec reniflard fetch simulant Qdrant). En revanche les backends « réels » via plugin/ST sont en dessous : `standard.js` 66,3 % (209/315),
`qdrant.js` (client plugin) 75,9 % (243/320), `backend-registry.js` 57,4 % (101/176 — sélection/routage), `tokenizer-lock.js` 66,2 %, `builtin-transport.js` 12,5 %. Le comportement face à un vrai serveur Qdrant/ST n'est couvert qu'en E2E, avec
`skipIfQdrantUnavailable()` — donc même « vert » en E2E, il ne prouverait pas la couverture Qdrant.

**Migrations.** Plutôt bien couvertes unitairement — `src/app` 88,9 % lignes et les 9 fichiers `settings-migration-*.js` à 100 % lignes (testés par `tests/settings-migration-*.test.js`, dont l'idempotence). Le maillon faible est l'orchestration au démarrage :
`network-startup.js` 38,2 % lignes (13/34, 1/10 fonctions) et `src/index.js` 68,1 % lignes / 23,1 % fonctions. Les transformations de settings sont prouvées, leur enchaînement réel au boot ne l'est qu'en E2E. **Recoupe le point 15 de §6 (chemin de démarrage
des collections retirées sans test).**

**Tests « markup only » ?** 5 fichiers `tests/*-markup.test.js` ; au sens strict (imports `src/` uniquement `*-markup.js`), 3 fichiers : `content-vectorizer-markup.test.js`, `database-browser-markup.test.js`, et `gui-dna-guards.test.js` (qui scanne tout `src/`
: longueurs de hints, styles inline, classes cherchées par sélecteurs, couleurs, contraste palette — tests statiques précieux, pas du markup cosmétique). Les 9 `tests/*-page.test.js` ne testent pas que le markup : ils montent les pages avec un `$`/store simulé
et vérifient le comportement. Reste que la couverture du glue de page est partielle (`database-browser.js` 50,8 %, `settings-panel.js` 0 %).

**Flaky / timeouts.**

- Aucun flaky observé : deux runs complets donnent les mêmes totaux et les mêmes temps sur les tests lents.
- Tests lents déterministes : 7 tests > 1 s, 11 > 500 ms. Trois tests de `builtin-qdrant.test.js` durent **7020-7027 ms** sur les deux runs (payload indexes refusés / sans réponse / erreur serveur), un test `h0-memory` 3005 ms, deux tests `vector-query-routing` 1002 ms chacun (retry embedding 1000 ms réel). Le timeout vitest est de 10 s : les tests à ~7 s n'ont que ~3 s de marge sur machine/CI chargée — risque de timeout, d'autant qu'ils utilisent `vi.useFakeTimers()` + `runAllTimersAsync()` tout en prenant ~7 s mur, ce qui est compatible (hypothèse, non prouvée) avec le backoff réel 1 s + 2 s + 4 s de `builtin-qdrant.js:267,286` non entièrement simulé.
- Aucun `describe.skip`/`it.skip` codé en dur dans les unitaires (grep : seul `skipIf` présent est `tests/gui-dna-sync.test.js:11`) ; les 6 skips viennent de l'environnement (repo `mvu-helper` absent).

### 5.5 Bug reproduit par probe jetable (06 §4)

**Cible :** `validateLLMConfig` (`src/features/llm-provider/llm-config-validation.js`), couverture 29,4 %. Sa fonction est de *rapporter* une mauvaise config en `{ ok: false, reason }`. Or elle fait `.toLowerCase()` / `.trim()` directement sur les valeurs de
settings, sans coercion en string : un settings non-string (corrompu, migré, édité à la main — l'UI écrit toujours des strings, `settings-panel.js:557`) la fait **planter en TypeError** au lieu de retourner une raison.

Probe : `/tmp/opencode/probe-validate.test.js` (+ config jetable `/tmp/opencode/vitest.probe.config.mjs`, root `/tmp/opencode`), qui mocke uniquement `api-keys.js` et `llm-provider-call.js` et importe le vrai module (+ le vrai `constants.js`, pur). Aucun
fichier du repo touché. Commande `npx vitest run --config /tmp/opencode/vitest.probe.config.mjs` → **3 tests, 3 échecs :**

```
provider numerique -> raison Unknown provider, pas de crash
TypeError: ((intermediate value) || "openrouter").toLowerCase is not a function
  ❯ validateLLMConfig …/llm-config-validation.js:20:64
modele numerique -> raison model not set, pas de crash
TypeError: ((intermediate value) || "").trim is not a function
  ❯ validateLLMConfig …/llm-config-validation.js:26:48
vllm url numerique -> pas de crash
TypeError: ((intermediate value) || "").trim is not a function
  ❯ validateLLMConfig …/llm-config-validation.js:38:53
Test Files 1 failed (1)   Tests 3 failed (3)   Duration 120ms
```

**Sévérité : faible** (déclencheur = settings corrompus/non-string, pas atteignable via l'UI normale), mais réel et cohérent : le même motif non défensif existe ailleurs — `eventbase-extractor.js:216,276,297,312,451`, `story-state.js:272,280`,
`eventbase-read-again.js:118` — alors que `llm-provider/inherited-connection.js:36` utilise déjà un helper défensif `textOf(...)`. Correction attendue (hors périmètre de cet audit) : coercer via `String(value ?? '')` / `textOf` avant
`.toLowerCase()`/`.trim()`.

### 5.6 Ce que les tests prouvent et ne prouvent pas

**Prouvé par l'exécution :**

- 4 733 tests verts sans flaky sur 2 runs, en environnement node, réseau mocké ;
- migrations de réglages à 100 % lignes, idempotence comprise ;
- logique pure `-core` quasi exhaustive (budget, réutilisation, dédup, fenêtre récente du summarizer, corpus-stats en tranches vs passe unique, stemmer EN, collisions sparse sur vocabulaire synthétique) ;
- lint, knip, depcruise, named-exports, duplicates verts ;
- couverture lignes hors-vendor 82,27 %.

**Non prouvé :**

- tout round-trip réel fournisseur (chat, embedding, décisions Jev) : le réseau est remplacé dans les tests ;
- le comportement face à un vrai Qdrant / vrai plugin / vrai ST : couvert seulement en E2E, inexécutable ici et auto-skipant sans Qdrant ;
- la qualité des classements : aucun jeu de requêtes étiquetées, aucun Recall@K (voir §7.11 — les tests de ranking utilisent des scores fabriqués) ;
- le glue UI : `settings-panel.js` 0/962 lignes jamais chargé par vitest ;
- les deux gates hôte (`host-imports`, `profile-request-signal`) : SKIP, exit 0 ;
- l'E2E Playwright : listable (17 tests), non exécutable (ni navigateur, ni ST).

> **Encadré — Verdict de la section 5.** 4 733 passés, 0 échec, 82,27 % hors-vendor : c'est un socle de non-régression solide pour la logique pure. Ce n'est pas une preuve d'exécution réelle dans TauriTavern, ni une preuve de qualité de rappel. Les deux gates
> SKIP et l'E2E inexécutable doivent être dits à chaque « tout est vert ».

## 6. Anciens rapports : ce qui est fait, ce qui reste, ce qui est devenu obsolète

### 6.0 Corpus et étiquettes d'origine

HEAD vérifié : `59a0030d` « Merge branch 'port/vectfox-dev-4.1.27' » (VectFox Dev 4.1.20→4.1.27 adapté).

Corpus lu intégralement par la note 05 :

| Document | Lignes | État au moment de l'écriture |
|---|---|---|
| `RAPPORT-AUDIT.md` | 269 | HEAD `c1b6fb3c` (port VectFox **4.1.9**), mises à jour jusqu'au lot 1 (10 déc.) et au port 4.1.27 (11 déc., l. 27) |
| `RAPPORT-AUDIT-annexe-idees.md` | 1365 | 37 fiches (35 gardées, 2 écartées : n°35, 37) |
| `vecttauri-research/reports/Documentation complète, audit et roadmap RP — VectTauri.md` | 461 | HEAD `026f7b39` (4 déc.), fiches P0-P2, horizons H0-H3 |
| `vecttauri-research/reports/VectTauri features and performance.md` | 126 | 21 leviers classés |
| `vecttauri-research/reports/VectTauri travaux décembre 2026.md` | 179 | bilan d'exécution Phase 0/1 (22 commits) |
| `vecttauri-research/reports/H0 — état final.md` | 52 | H0 déclaré fait, arbre non commité à l'époque |
| `vecttauri-research/audit/01-transport-backends-tauri.md` | 270 | fiches 01-07, HEAD `026f7b39` |
| `vecttauri-research/audit/02-moteur-memoire-rp-et-optimisations.md` | 256 | fiches 1-9, HEAD `026f7b39` |
| `vecttauri-research/audit/03-recherche-rp-et-axes-amelioration.md` | 288 | 8 axes, horizons H0-H3 |
| notes `features and performance/{ecosystem,long-context,memory-architecture,performance}.md` | 163/191/227/240 | notes sources des 21 leviers |

`docs/superpowers/` : 6 specs + 6 plans (abandoned-route-memory, current-earlier-labels, event-variety, presence-hints, swipe-search-reuse, auto-sync-new-chats) — tous implémentés entre le 9 et le 11 déc. (§6.6).

Étiquettes utilisées dans cette section et dans tout le rapport :

- **[VectFox amont]** : code/mécanisme venu de `KritBlade/VectFox` (`vectfox/Dev`, branche par défaut du port) ou du plugin Similharity amont (`vectfox/Similharity-Plugin-Dev`).
- **[VectTauri lunarcadedigital]** : fonctionnalité propre au fork préexistant (arbre `core/`+`backends/`+`providers/`+`utils/`, schéma 1.3), reprise ensuite dans ce dépôt.
- **[Samsli69 ce dépôt]** : fonctionnalité propre du fork publié (`src/features/vecttauri/` : Story State, Core Facts, inspecteur ; caches ; correctifs de décembre 2026). Vérifié : `git ls-tree vectfox/Dev src/features/vecttauri` est vide, aucun `keyword-boost`/`core-facts`/`story-state` amont.
- **[Adaptation TauriTavern]** : réécriture du transport/déploiement pour la WebView (shim `builtin-*.js`, pont `/api/vector/*` redb+candle, coffre de clés local, fetch natif).

Statuts : **FAIT** (preuve code actuel) / **PARTIEL** / **NON FAIT** / **OBSOLÈTE** (rapport dépassé ou écarté volontairement) / **RÉGRESSÉ**.

### 6.1 `RAPPORT-AUDIT.md` — points 1 à 22 et écarts du shim

| # | Item | Origine | Statut actuel | Preuve |
|---|---|---|---|---|
| 1 | Vecteurs LoreBase jamais supprimés de Qdrant (filtre `has_id` en trop) | **[Adaptation TauriTavern]** — bug du shim ; le plugin amont filtre déjà par payload `hash` sous tenant (`vectfox/Similharity-Plugin-Dev:qdrant-backend.js:1491-1509`) | **FAIT** (depuis `3f808c03`, 7 déc.) | `builtin-qdrant.js:575-582` (`scopeOf` retire les hashes → pas de clause `has_id`), `:946-948`. Réserve : les points déjà orphelins ne sont pas purgés (rebuild requis) ; chemin non-tenant par identifiants numériques, correct pour les points stockés sous leur hash |
| 2 | Épingles Core Facts ne suivent ni branche ni fenêtre relue | **[Samsli69]** (Core Facts/pins) × **[VectFox amont]** (fork/replacement) — jonction | **FAIT** (test unitaire seulement) | `3f808c03` ; `eventbase-fork.js:219` + `pinsCarriedToBranch` testé `tests/eventbase-fork-core.test.js:182-186`. **Reste** : pas de test bout-en-bout recopie branche, cas « rien ne remplace » sans test |
| 3 | Insertion Qdrant via le cache de requêtes (éviction + hedge annulé) | **[Adaptation TauriTavern]** | **FAIT** | `builtin-qdrant.js:643-645` : `skipCache: true, signal` avec commentaire explicite |
| 4 | Le shim ne rejette pas pendant un handler bloqué (Stop/timeout sans effet) | **[Adaptation TauriTavern]** — corrigé amont côté plugin par `6e9e1c55`, réimplémenté dans le shim | **FAIT** | `builtin-similharity.js:1113-1139` (`endedByAbort` + `throwIfAborted` avant/après, handler continué en arrière-plan) |
| 5 | Repli fetch natif Tauri avec la clé Qdrant, redirection non prouvée | **[Adaptation TauriTavern]** ; amont plugin corrigé par `6bf3acce` (redirection même hôte seulement, jamais https→http) | **PARTIEL** (inchangé depuis le rapport l. 28) | `builtin-qdrant.js:146-157` : `maxRedirections: 0` passé à `getTauriHttpFetch()` — qui peut rendre `window.__TAURI__.http.fetch` **ou** `__TAURITAVERN__.http.fetch` (`:138-143`) ; rien ne prouve que le second honore l'option ni que `redirect:'error'` (`:233`) soit mappé. **Jamais vérifié dans TauriTavern** |
| 6 | Cache embeddings : requête annulée « rejoignable » | **[Samsli69]** (Phase 1 `eb8e65c6`) | **FAIT** | `embedding-cache.js:19-21,200-201,231` (signal isolé par appelant, vol annulé non rejoint) ; commit `bc6d5e8b` |
| 7 | Cache StoryArc : invalidation ignorée pour clés inconnues | **[Samsli69]** (cache de session H0) | **FAIT** | `story-arc-events-cache.js:18-20,70-88` (compteur de génération + époque globale `_epoch`, clés cibles même jamais vues) |
| 8 | Cache StoryArc : liste dégradée cachée comme « aucun événement » | **[Samsli69]** | **FAIT** | `story-arc-retrieval.js:152` (`isWholeListing: events.length > 0 \|\| items.length === 0`) + `c114f69c` |
| 9 | Édition Database Browser n'invalide pas le cache StoryArc | **[Samsli69]** (Chunk Visualizer) × **[VectFox amont]** (event-edits) | **FAIT** | `chunk-visualizer.js:425-461` passe par `writeEditedFields`/`writeEventText` → `eventbase-event-edits.js:102,121,187,199,224` (`invalidateStoryEventsCache`) |
| 10 | Cache StoryArc : ni expiration ni vidage au changement de backend/serveur | **[Samsli69]** | **FAIT** | `story-arc-events-cache.js:11` TTL 5 min, `:28-31` comparaison `source`, `story-arc-retrieval.js:162-165` (`storyEventsSourceOf` backend + hôte:port Qdrant) |
| 11 | Cache Core Facts : lecture ratée servie 5 min comme complète | **[VectTauri lunarcadedigital]** (cache `53f4d9b7`), borné en (c) | **FAIT** | `eventbase-core-facts.js:104` (`if (!isPartialRead) setCachedCoreFacts(...)`) + `c114f69c` |
| 12 | Cache shim : purge-all remet les compteurs à zéro, liste en cours recache du purgé | **[Adaptation TauriTavern]** | **FAIT** (lot 1, 10 déc.) | `builtin-similharity.js:106,131,144,182` (`_purgeAllGen`) ; commit `7135d739` |
| 13 | Dédoublonnage Core Facts absent en StoryArc/Agent Mode (double injection) | **[VectFox amont]** (StoryArc/Agent) × **[VectTauri lunarcadedigital]** (Core Facts) ; « antérieur au port » | **FAIT** | `acb1abf3` : `agentic-retrieval.js:148,215`, `eventbase-retrieval.js:901,920` (`dedupeAgainstCoreFacts`) |
| 14 | Summarizer : lecture sans signal quand la pointe n'est pas en mémoire | **[VectFox amont]** (fichier) ; infrastructure `timed-run` du port 4.1.x | **FAIT** | `summarizer-injection.js:440-465,516` (signal propagé, `signal?.aborted` relance) ; `acb1abf3` |
| 15 | Collections retirées : module importait un symbole inexistant, verrous lorebooks jamais migrés | **[VectFox amont]** — omission amont corrigée d'abord **désactivée sciemment** côté (b), rebranchée le 7 déc. (`add04624`) | **FAIT** (politique inversée, contradiction C2 §6.7) | `app/retired-collections.js:26-30` → `collections/index.js:76` ; appelé `network-startup.js:42,136`. **Reste** : aucun test du chemin de démarrage (`retired-collections.test.js` ne teste que la fonction ; `network-startup.js` 38,2 % lignes, §5) |
| 16 | Toast Standard accusant la base au lieu de l'embedding hôte | **[Adaptation TauriTavern]** | **FAIT** | `acb1abf3` : étape « Standard, which embeds the search text first » (`eventbase-search.js`, `embedding-sources.js`) |
| 17 | Story State : boutons manuels (chat brut) vs auto (ordre d'histoire) | **[Samsli69]** pur (Story State né chez (b), corrigé en (c)) | **FAIT** (code, sans test) | `settings-panel.js:1739-1743` : `storyMessages()` pour Update **et** Rebuild. Rapport l. 128 : « une ligne de code sans test » — toujours aucun test des boutons |
| 18 | Miroir de config LLM lu jamais écrit | **[VectTauri lunarcadedigital]** (`ce38e817`) | **FAIT par suppression** (`add04624`) | Aucune occurrence `llm_config_mirror` dans `src/` (grep vide) |
| 19 | Textes « Turn off model thinking » | **[Samsli69]** (menu Reasoning effort) sur textes **[VectFox amont]** | **FAIT** | Grep « Turn off model thinking » vide ; « Reasoning effort » `model-config-notifier.js:125`, `agentmode-page-markup.js:91`, `llm-provider-call.js:659` |
| 20 | Boost par mots-clés du shim (retiré chez l'amont) | **[Adaptation TauriTavern]** — le shim avait gardé l'ancien `core/keyword-boost.js` que VectFox Dev a supprimé ; boost né chez (b) `d8fa4bc7` | **FAIT par retrait** (`add04624`) | Aucun `applyKeywordBoosts`/`keywordBoost` dans `builtin-similharity.js` ; cosinus seul renvoyé, boost appliqué une fois dans `vector-api.js`. Effet classement Standard **non mesuré** |
| 21 | Ligne de log « Final events after dedup + trim » disparue | **[VectFox amont]** — régression de port | **FAIT** | `eventbase-retrieval.js:927` |
| 22 | `npm test` sans `knip --production` | **[Samsli69]** (package.json du fork) | **FAIT** | `package.json:8` (`knip && knip --production`) ; au passage hook `onUpdate` réexporté (`index.js:4`, cf. `757c3aca`) |
| Shim-A | Signal d'annulation « à l'envers » du plugin (écritures Qdrant autres que l'insert reçoivent le signal ; attentes entre essais l'ignorent) | **[Adaptation TauriTavern]** vs plugin amont | **NON FAIT, latent** | `builtin-qdrant.js:1942-2030` passe `init.signal` à **toutes** les routes ; le plugin ne le passe qu'en lecture/insertion. Aucun appelant actuel n'expose le cas — inchangé au HEAD |
| Shim-B | URL Qdrant sans clé refusée (403), plugin connecte | **[Adaptation TauriTavern]** — choix voulu et testé du fork (`7ff1d31b`) | **PARTIEL assumé** | Refus gardé ; l'adresse hôte:port sans clé fonctionne. Décision non rouverte |
| Shim-C | RRF k=60 envoyé sur Qdrant 1.16+ (plugin laisse le défaut k=2) | **[Adaptation TauriTavern]** | **FAIT** (7 déc.) | `builtin-qdrant.js:118-120` (`RRF_QUERY = {fusion:'rrf'}`, `rrfK` non transmis) ; doc corrigée (`Doc/technical/hybrid-backend-comparison.md:292,322`). Le k=60 client Standard subsiste (`hybrid-search.js:60`, `index.js:252` « Qdrant uses its own, 2 ») — **l'A/B k=2 vs 60 reste NON FAIT** (rang 15, §6.3) |
| Shim-D | `PATCH /chunks/:hash/text` sans filtre tenant supprime le point réécrit | **[Adaptation TauriTavern]** | **NON FAIT, latent** | `builtin-qdrant.js:1000-1027` : l'insertion fusionne le tenant du point existant (`:1002`), mais si `!hasTenantScope(body)` le delete vise `{points:[existing.id ?? oldHash]}` (`:1026`) après réinsertion — si l'id est conservé, il vise le nouveau point. Aucun appelant n'atteint ce cas aujourd'hui |
| Shim-E | Un index de payload refusé bloque la collection | **[Adaptation TauriTavern]** ; le plugin amont journalise et continue pour **tout** échec d'index | **FAIT** (lot 1, plus strict que le plugin) | `builtin-qdrant.js:329-342,369,379` : 4xx de refus → log + continue ; réseau/5xx/401/403/404/408/429/499/timeout → remonte (`0ece3b18`). Divergence délibérée : le timeout d'index échoue toujours, contrairement au plugin |
| Shim-F | IDs de clés LoreBase = FNV si `crypto.subtle` absent | **[Adaptation TauriTavern]** | **FAIT** (lot 1) | `src/shared/sha256.js` (SHA-256 JS pur) ; `a44782cc`. Les anciens points FNV sont remplacés à la prochaine écriture / atteints à la suppression |
| Shim-G | Second `throwIfAborted` ajouté par l'auditeur | **[Adaptation TauriTavern]** | **FAIT-encadré** | Pas de régression conclue par le vérificateur ; `builtin-similharity.js:1117-1119` |

**Écart amont (§2 du rapport d'origine) :** à 4.1.9, « 0 fichier présent seulement chez Dev, 0 correctif manquant ». Au HEAD, le port 4.1.27 (`59a0030d`, 57 fichiers) n'apporte que : Stop des passes liées (liens StoryArc, clés LoreBase, Entity-Lore —
`b65ed6fc`), file d'appels équitable par connexion déjà portée en 4.1.19 (`901d03e9`), Jev/Gemini Decision (`6afa8726`), import/fork par l'insert du backend (`cf908b08`, `94599d29`), branche/checkpoint annoncés comme nouvelle histoire (`3affdc68`, `d2d31598`).
**Aucun de ces commits ne corrige un point 1-22** : ils traitent des sujets postérieurs à l'audit. Le remote `vectfox/Dev` est au même `805771b3` que le port — **rien en attente amont non porté** au jour de l'audit (les sujets `35c5eca5…` sont les originaux
des commits adaptés `b8512572…`).

### 6.2 Documentation et fiches P0-P2 / H0

| Item | Origine | Statut | Preuve |
|---|---|---|---|
| Page `lorebase-choose-entries.md` obsolète, README « 4.0.0 », vue Standard/Advanced absente, 10 pages manquantes, liens cassés, « quatre valeurs », point 19 | **[VectFox amont]** docs portées + **[Adaptation]** README fork | **FAIT** (lot du 7 déc., `1489d01a`) | Page supprimée ; `README.md:3` « jusqu'à 4.1.27 », `:216` vue Standard/Advanced, `:969-978` historique incluant H0 et les ports 4.1.19/4.1.27 |
| README JP/KR/ZH « deux commits de retard, plugin requis » | **[VectFox amont]** | **PARTIEL / OBSOLÈTE partiel** | Les trois fichiers sont des **stubs** de 3 lignes depuis `9b1e44a1` (« pas de plugin requis, voir le README FR ») — l'accusation « plugin requis » est donc inexacte au HEAD, mais aucune traduction complète n'existe. Toujours vrai faute de traducteur (contradiction C7, §6.7) |
| Image inutilisée 1,9 Mo | **[Samsli69]** (assets du fork) | **NON FAIT** | `assets/20260514_163417_vecttauri.jpg` (1,8 Mo) toujours présente, référencée nulle part hors le rapport ; suppression en attente d'accord |
| P0-1 Last Retrieval : clé UUID vs nom de chat, composantes absentes | **[Samsli69]** (inspecteur né chez (b) `f2763270` avec clé cohérente ; divergence introduite par le rebase en (c)) | **FAIT** | `retrieval-inspector.js:57` lit `getChatUUID()` ; `09f43310` (H0) |
| P0-2 : 48 fichiers `core/`,`backends/`,`providers/`,`utils/` encore runtime ; `coreFactsInjection` sans timeout | **[VectTauri lunarcadedigital]** (arbre pré-rebase conservé par le port 4.0.0) | **FAIT** | Arbres absents du dépôt ; règle `no-legacy-root-tree` dans `.dependency-cruiser.cjs` ; `09f43310` + `1784db30` ; Core Facts borné par le run minuté (`eventbase-reply.js:229`) |
| P0-3 : `STORY_STATE_PROMPT_TAG` non nettoyé ; toast de coupe sans Core Facts/Story State ; défauts divergents ; éditeur/Undo orphelins | **[VectTauri lunarcadedigital]** (Story State né chez (b) `965cad83`) | **FAIT** | `eventbase-reply.js:23,112-115` nettoie les 4 tags ; défauts alignés `index.js:462-464` = `story-state.js:45-47` (3/2000/1000) ; éditeur+Save+Undo `settings-panel.js:1728-1764`. Ancien rapport C4 devenu obsolète (§6.7) |
| P0-4 : Diagnostics Qdrant Cloud `apiKey: null` → 403 | **[Adaptation TauriTavern]** | **FAIT** | `infrastructure-checks.js:320-333` résout `resolveQdrantApiKey()` |
| P1-1 : boîte clé Qdrant (état au reload, corbeille, migration legacy, fallback fetch natif) | **[Adaptation TauriTavern]** | **FAIT*** | `builtin-qdrant.js:1850` (`hasBuiltinKey`), `api-key-boxes.js:137,158`, `index.js:656-665`. *Le repli natif reste le point 5 PARTIEL ; une clé déjà déplacée dans les secrets ST doit être recollée |
| P1-2 : auto-pin, invalidation cache, dédup Core Facts, défaut `eventbase_core_facts_max` | **[VectTauri lunarcadedigital]** mécanismes perdus au rebase | **FAIT** | `eventbase-store.js:517` (`pickAutoPinHashes`), invalidations `:522,613,715,988`, `vector-api.js:573,600,1088,1155`, `eventbase-event-edits.js:101-223` ; défaut déclaré `index.js:345` (=0, UI alignée) |
| P1-3 : Standard `getSavedHashes`/`queryMultipleCollections`/`purgeAll` hors shim, `nativeMeta[i]?.score`, collections mixtes | **[Adaptation TauriTavern]** | **FAIT** sauf collections mixtes | `standard.js:178-193,640-642,853-858` ; `builtin-similharity.js:573`. **Reste** : collection mixte (vecteurs KV + redb) toujours par bascule globale, aucune fusion/avertissement |
| P1-4 : double cache embeddings, `*_url_override` ignoré, single-flight non isolé, `finally` destructeur | **[Samsli69]** (cache Phase 1) × **[Adaptation]** | **FAIT** | `vector-api.js:616,635-640` ; `embedding-cache.js:200-210,307-308` ; cache unique selon `09f43310` |
| P1-5 : course `corpus-stats.js` (invalidation écrasée par les yields) | **[VectFox amont]** (passe IDF) × **[Samsli69]** (découpage par tranches `4c97c804` sans compteur) | **FAIT** | `corpus-stats.js:41,47-54,119-122,246,294` (`_generations`) |
| P1-6 : régression `measurePageCoverage` (cibles limitées à la page de 50) | **[Samsli69]** (pagination `9043d433`) | **FAIT** | `database-browser.js:1031-1040` (`story_links.some(link => Boolean(link?.event_id))`) |
| P2-1 : scans 50 000 restants (StoryArc par tour, Core Facts, Summarizer Standard, ghosting 1er tour) | **[VectFox amont]** (pattern `LIST_WHOLE_COLLECTION`) | **PARTIEL** | Cache de session StoryArc + requête par IDs Core Facts + filtre `handleList` faits en H0 ; mais `story-arc-retrieval.js:41,147` garde `limit: 50000` (servi par cache TTL 5 min), `summarizer-injection.js:368,465` garde le fallback liste complète sur Standard (filtre **après** chargement de toute la collection), `collection-export.js:98` idem. Le commentaire amont Dev dit lui-même « indexed so a *future* order_by can page… » — l'amont n'a pas supprimé le scan non plus |
| P2-2 : `search_pieces` jetant le milieu ; `callLlmForJson` strict | **[Samsli69]** (cap 2+2 de `60595199`) / **[VectFox amont]** (parseur JSON) | **FAIT** | `eventbase-retrieval.js:330-362` échantillonnage **uniforme** (plus 2+2), log des pièces jetées ; `agentic-retrieval.js:808-836` extraction du premier objet JSON équilibré |
| P2-3 : Diagnostics (clés inexistantes), chaînes plugin résiduelles, « Simiharit » | **[Adaptation TauriTavern]** | **FAIT** | Greps vides sur `Simiharit`, `Install Similharity`, `qdrant_mode`, `qdrant_cloud_url` dans `src/` ; `diagnostics-dialog.js:187,198` lit `qdrant_use_cloud`/hôte:port |

**H0 — état final :** toutes les fiches cochées « fait » sont confirmées au HEAD par le code (commits `09f43310`, `1784db30`, puis `acb1abf3`, `c114f69c`, `add04624`). Seule fiche « non fait », H0.3 (A/B RRF), est toujours non faite (rang 15). Les limites
restantes listées par H0 (Summarizer Standard clé par clé au 1er tour — maintenant filtré en mémoire mais pas indexé ; clé Qdrant à recoller ; CORS sans fetch natif) sont toujours les mêmes au HEAD.

### 6.3 Les 21 leviers

| Rang | Item | Origine | Statut | Preuve / écart |
|---|---|---|---|---|
| 1 | Standard sans vecteurs : cosine JS sur vecteurs absents = 0 | **[Adaptation TauriTavern]** | **FAIT** (`de0d3630`) | `builtin-similharity.js` `handleQuery` route natif si pas de vecteurs stockés ; `standard.js:538-547` envoie le texte |
| 2 | Clé Qdrant jamais lue (403) | **[Adaptation TauriTavern]** | **PARTIEL** | Nominal corrigé (`7ff1d31b`, P1-1) ; angles morts fermés en H0 ; restent point 5 (fetch natif) et URL-sans-clé refusée par choix |
| 3 | `transformers` casse la recherche Standard (501) | **[Adaptation TauriTavern]** | **FAIT pour Standard** | Recherche via `/api/vector/query` hôte ; reste 501 **voulu** sur Qdrant/Test connection (`builtin-embedding.js` `canEmbedInWebView`), documenté `README.md:839` |
| 4 | Éditer un événement perd son identité/liens | **[VectFox amont]** (issue amont #19) + **[Adaptation]** (exigence re-embed Qdrant) | **FAIT** | L'amont Dev contient déjà l'édition par `event_id` (`eventPointHash`, `writeEventText` amont — **corrigé amont avant le port 4.1.9**, pas un ajout du fork) ; côté fork, `eventbase-event-edits.js:117-205` |
| 5 | Diagnostics ère-plugin (404, « installez le plugin ») | **[Adaptation TauriTavern]** | **FAIT** | P2-3 ci-dessus ; sondes `/health` + `/backend/init/vectra` du shim (`builtin-similharity.js:1146-1153`) |
| 6 | Balayages O(N) par réponse (Summarizer 50 000, StoryArc, listings trim) | **[VectFox amont]** | **PARTIEL** | Voir P2-1 : filtre serveur Qdrant fait (`ff9f35f2`), caches faits ; scans entiers toujours présents (`LIST_WHOLE_COLLECTION`, export, fallback Standard) |
| 7 | Aucun cache d'embedding | **[Samsli69]** Phase 1 | **FAIT** | `embedding-cache.js` LRU 256 + single-flight (`eb8e65c6`→`f9cb8e00`), clé endpoint (`bca46cd8`) |
| 8 | Bornes de réponse séquentielles (60 s / 160 s) | **[VectFox amont]** (reply step) | **FAIT** | `0f7c7aa9` Promise.all + run minuté (`timed-run.js`, porté 4.1.x) ; points 13/14/16 montrent les branches bornées/cancelables |
| 9 | Payload complet à chaque requête Qdrant | **[VectFox amont]** (`with_payload: true`) | **PARTIEL** | Mécanisme sélectif présent (`builtin-qdrant.js:122-129` `resolveWithPayload`, `qdrant.js:345,986` `['hash']`) mais le défaut reste `true` (`:810,886,1061`) et les chemins d'injection ne demandent pas de liste de champs resserrée |
| 10 | Pièces non plafonnées ; 1 appel LLM/événement liens StoryArc | **[Samsli69]** (cap) / **[VectFox amont]** (lots) | **FAIT** | Cap `eventbase_max_search_pieces` (`60595199` + échantillonnage P2-2) ; liens par lots de 5 avec repli unitaire (`story-arc-links.js`, Stop durci en 4.1.27 `b65ed6fc`) |
| 11 | Enregistrement fenêtre O(n²) | **[VectFox amont]** (stockage fenêtres) | **FAIT** | `4e50955b` append en place (travaux : 54,8 ms → 0,5 ms / 10 000 fenêtres) |
| 12 | Passe IDF bloquant l'UI | **[VectFox amont]** (`corpus-stats.js`) | **FAIT** | Tranches 250/40 ms (`4c97c804`) + course corrigée (P1-5) ; `FETCH_LIMIT=10000` tronque toujours silencieusement au-delà (01-4) |
| 13 | Database Browser séquentiel à l'ouverture | **[Samsli69]** (pagination `9043d433`) | **PARTIEL** | Ligne StoryArc links paginée par 50 ; le Chunk Visualizer charge toujours toute la collection (`fetchLimit 0` par défaut, seul l'affichage DOM est paginé — audit 02 §3.6, toujours vrai) |
| 14 | Préfixe LoreBase non byte-stable, plus gros coût LLM | **[VectFox amont]** (pick High Accuracy) | **PARTIEL** | Mesuré seulement (`9106eaf9` : `pickCacheShare` `lorebase-reply-core.js:271`, log `lorebase-reply.js:239`) ; le prompt n'a **pas** été réordonné (choix assumé : ~1 % de gain contre risque) ; le cache du prompt **principal** n'est toujours pas mesuré (idée 30) |
| 15 | RRF k=2 (Qdrant) vs k=60 (client) non comparables, A/B requis | **[Adaptation TauriTavern]** | **PARTIEL** | Alignement doc + envoi `{fusion:'rrf'}` faits (Shim-C) ; `hybrid_fusion_method: 'weighted'` existe côté client (`hybrid-search.js:405`) mais **aucun A/B sur requêtes étiquetées n'a eu lieu** (H0.3 « non fait », toujours) faute de harnais (rang 20) |
| 16 | Budget de tokens + plafond du bloc injecté | **[Samsli69]** proposé | **NON FAIT** | `eventbase-injection-core.js:7,405` : « No hard character budget is enforced » — toujours écrit au HEAD (01-7). Seuls plafonds : compteurs Top-K, lignes StoryArc, `summarizer_injection_max_chars` (bloc Summarizer seul) |
| 17 | Fallback verbatim (`key_quotes`, collection messages bruts) | **[Samsli69]** proposé (schéma amont 1.4 sans citations) | **NON FAIT** | Aucun `key_quotes` dans `src/` (grep) ; schéma toujours **1.4** (`eventbase-schema.js:53`, identique amont Dev) ; `scene_time` verbatim existe (`eventbase-schema.js:279-320`) mais ce n'est pas le texte des messages. La résolution à la volée `source_window_start..end` n'existe pas |
| 18 | Supersession bi-temporelle (`valid_from`/`superseded_by` + passe) | **[Samsli69]** proposé (levé inspiré Zep/MindMemOS) | **NON FAIT** (substitut partiel) | Aucun champ `valid_*`/`supersedes`/`state_domain` (grep : 2 faux positifs de commentaires) ; substitut lecture seule livré le 9 déc. : étiquettes `changed_since` (§6.6) — **un label n'est pas une supersession** (pas de statut stocké, pas de pénalité, pas de réconciliation) |
| 19 | Édition/consolidation UX (merge/split/aperçu/undo) | **[VectFox amont]** (Chunk Visualizer, Compact) | **PARTIEL** | Édition unitaire par événement + épingles + suppression en masse existent (amont) ; **manquent** merge, split, aperçu avant écriture, undo (confirmations « cannot be undone », `chunk-visualizer.js:506,531`) — aucune curation par lot type Memory Books/CharMemory |
| 20 | Harnais d'évaluation in-UI (rappel sur son propre chat) | **[Samsli69]** proposé | **NON FAIT** | Aucun « Recall Lab » / probe set / Recall@K dans `src/` (grep vide) ; restent Query Tester, inspecteur (motifs de rejet), comparaison natif-vs-JS — des briques d'observabilité, pas une mesure |
| 21 | Nœuds saga/arc au-dessus du graphe | **[Samsli69]** proposé | **NON FAIT** | Aucun `record_level`/nœud arc/saga (grep : seuls `context.arc()` canvas) ; `bigger_plot` liste toujours la collection (`story-arc-retrieval.js:41`) |
| — | Migration modèle d'embedding (bge-m3/Qwen3) | **[Samsli69]** proposé | **NON FAIT volontaire** | Aucun chemin migration/essai dans `src/` ; décision toujours « pas sans mesure » — cohérent avec l'absence du rang 20 |

### 6.4 Audit 03 — les 8 axes et horizons H1-H3

| Axe | Origine | Statut au HEAD |
|---|---|---|
| 1. Budget tokens strict + anti Lost-in-the-Middle | **[Samsli69]** | **NON FAIT** (rang 16 ; l'ordre chronologique du bloc et les labels existent, pas d'allocateur inter-blocs) |
| 2. KV-cache 3 zones + epoch lock | **[Samsli69]** | **PARTIEL** : l'*epoch lock* sur swipe est livré sous forme de réutilisation de recherche (§6.6, idée 32a) ; les zones 1/2/3, le déplacement Core Facts en tête et l'alignement ghosting/TTL **non faits** ; aucun détecteur de casse (idée 30) |
| 3. Verbatim hybride `key_quotes` | **[Samsli69]** | **NON FAIT** (rang 17) |
| 4. Supersession bi-temporelle + dreaming | **[Samsli69]** | **NON FAIT**, substitut étiquettes (§6.6). L'idée annexe 18 (slot-keyed) n'apporte toujours pas de champs stockés |
| 5. Filtre épistémique `witnesses`/`known_by` | **[Samsli69]** | **PARTIEL** — première marche livrée : indices de présence (§6.6, `eventbase-presence-core.js:11` : « never dropped ») ; **aucun champ** `witnesses`/`known_by`/`epistemic_scope` au schéma, aucun mode Strict/Tagged, aucune propagation sur `revelation` |
| 6. Hiérarchie scène→arc→saga + curation UI | **[Samsli69]** | **NON FAIT** (rang 21 + rang 19) |
| 7. RP Recall Lab | **[Samsli69]** | **NON FAIT** (rang 20) |
| 8. Backend hybride Rust embarqué sans Qdrant | **[Samsli69]** / hôte TauriTavern | **NON FAIT** : StoryArc/Agent/LoreBase/Entity-Lore exigent toujours `vector_backend === 'qdrant'` (`story-arc-core.js:166`, `agentic-retrieval.js:101`, `lorebase-switch.js:32`, `story-arc-links.js:337`) ; aucun `/api/vector-hybrid`, `qdrant-edge`, sqlite-vec ou ONNX Rust côté extension |
| H1.1/H1.2/H1.3 | | NON FAIT / PARTIEL (swipe) / NON FAIT |
| H2.1-H2.4 | | Tous NON FAIT sauf la première marche présence (H2.2 partiel) |
| H3.1-H3.3 | | Tous NON FAIT (backend Rust, Recall Lab, RMM/dreaming — aucun compteur d'usage, grep vide) |

### 6.5 Annexe idées — les 37 fiches, statut au HEAD

Origine : toutes **[proposition de recherche]** (agents de l'audit du 7 déc.), à implémenter côté **[Samsli69 ce dépôt]**, sauf mention contraire. « Fait » = livré entre le 9 et le 11 décembre.

| # | Idée | Statut | Preuve / reste |
|---|---|---|---|
| 1 | PageRank associatif navigateur (graphe événements-entités) | **NON FAIT** | Grep `PageRank` vide ; StoryArc (héritage, Qdrant, appels LLM) marche les liens typés, le chemin normal n'utilise ni liens ni co-occurrence. À mesurer d'abord sur le banc (voir §10 HippoRAG) |
| 2 | Étiquettes actuel/ancien | **FAIT** (9 déc., `1f584c31`) | `eventbase-version-labels`/`changed_since` `eventbase-injection-core.js:86,140,251`, index sujets `eventbase-subject-index.js` ; limites restantes : n° StoryArc ≠ numérotation du bloc, espaces internes non normalisés (`eventbase-subject-keys-core.js:36` trim+lowercase seulement) — toujours ouvertes |
| 3 | Ancrage temporel par règles + routage sans LLM | **PARTIEL** | Seuls `first_time`/`last_time` StoryArc hérités existent (`story-arc-core.js:46-60`, LLM routeur, Qdrant) ; aucun parseur de cues ni filtre de plage sur le chemin normal/Standard |
| 4 | Enrichissement lexical seul (alias/fact-keys → sparse) | **PARTIEL** | Côté requête seulement, héritage StoryArc (`entitySearchText`) ; le texte sparse reste dense+keywords (`stored-chunk.js`), alias non indexés en écriture, dense non allégé |
| 5 | Extraction consciente de la mémoire (top voisins dans le prompt) | **NON FAIT** | L'extracteur ne reçoit aucun événement stocké (grep vide sur `eventbase-extractor.js`) ; compaction a posteriori héritée seule |
| 6 | Trackers d'état paresseux par sujet | **NON FAIT** | Story State global + Entity-Lore hérités inchangés sur ce point ; aucun `sync_point`, aucune chaîne par sujet |
| 7 | Couche chapitre/saga temps contigu | **NON FAIT** | Voir rang 21 |
| 8 | Notes de changement pré-calculées | **NON FAIT** | Aucun événement dérivé ; liens StoryArc typés hérités sans texte |
| 9 | En-tête de contexte de scène dans l'embed | **PARTIEL** | Déjà largement là par héritage : `buildEmbedText` embarque TIME/SCENE_TIME/CHARS/LOCS/ITEMS/KEYS/THREADS (`eventbase-schema.js:310-320`) ; manquent le label d'arc et les noms canoniques post-fusion Entity — l'idée survit surtout comme expérience alias-canoniques |
| 10 | Indices de rappel question-shaped indexés | **NON FAIT** | `keywords`/`open_threads` hérités seuls ; aucun champ `recall_cues`, aucun second vecteur |
| 11 | Diversité MMR sous budget | **PARTIEL→livré version douce** (9 déc., `8809d5d3`) | `event-variety-core.js` pénalise 15 %/répétition **par type** (pas par similarité vecteur, pas de budget tokens) ; limites ouvertes : score NaN (`:44` typeof NaN = number → jamais `>` bestScore, relégué sans l'être exprès), tous les `other`/sans type comptent comme un type (`:45,53` clé `''`) |
| 12 | Porte de recherche sans LLM (skip/continue/deep) | **NON FAIT** | `min_chat_length` hérité + forme `current` StoryArc (après appel routeur payant) seuls ; pas de gate par signaux. Le swipe-reuse (idée 32) couvre seulement la régénération, pas le tour ordinaire |
| 13 | HyDE (pseudo-événement hypothétique) | **NON FAIT** | Grep vide ; Agent Mode hérité fait de l'expansion multi-requêtes mots-clés (Qdrant, off par défaut), pas du document-shaped |
| 14 | Passe listwise « rien de pertinent » sur le chemin normal | **NON FAIT** | Le « cut » LLM existe seulement dans StoryArc hérité (Qdrant) ; chemin normal : seuil de score fixe, aucun verdict d'abstention |
| 15 | Requêtes bornées dans le temps (filtre + inversion récence) | **PARTIEL** | Voir idée 3 : formes StoryArc héritées ; pas de filtre de plage ni d'args temporels sur `/vf-search`, pas d'inversion du terme récence |
| 16 | Fusion hybride par score tunée par chat (remplace RRF) | **PARTIEL** | `weighted` client hérité (`hybrid-search.js:405`) ; Qdrant garde RRF natif (`{fusion:'rrf'}`) ; **aucun bouton Tune, aucun alpha mesuré** — dépend du rang 20 |
| 17 | Story State/Entity-Lore en patches delta | **NON FAIT** | `story-state.js:14-15` : « returns the NEW full note » toujours ; aucun id d'item ni opération ADD/EDIT/REMOVE |
| 18 | Supersession par slot (déterministe + LLM conflits implicites) | **NON FAIT** | Voir rang 18 ; seul le readout étiqueté (idée 2) existe |
| 19 | Accessibilité renforcée par l'usage (compteurs) | **NON FAIT** | Aucun `use_count`/`last_used` ; terme récence âge-seul hérité (0,10 × demi-vie) |
| 20 | Registre de fils/promesses typé avec résolution | **NON FAIT** | `open_threads` chaînes héritées + section libre Story State (`story-state-prompts.js:18,50`) ; aucun statut, aucun `resolves`, jamais fermés |
| 21 | Nœuds d'arc bornés par scène, routage seul | **NON FAIT** | Voir rang 21 / axe 6. La variante « jamais injectés à la place des feuilles » du vérificateur n'a pas été retenue faute de construction |
| 22 | File de maintenance au repos (dédoublonnage seul) | **PARTIEL** | Compact hérité = doublons **même fenêtre** ; aucun scheduler idle (`requestIdleCallback` grep vide), aucun pli inter-fenêtres |
| 23 | Audit d'extraction (oubliés + non-supportés) | **NON FAIT** | « Read again » hérité ré-extrait tout ; aucun scoring de risque ni verdict supported/unsupported |
| 24 | Moniteur de dérive de personnage | **NON FAIT** | Grep `drift` vide dans `src/` (hors commentaires) |
| 25 | Ledger de fils + rappels de payoff déclenchés | **NON FAIT** | Doublon de l'idée 20 sous un autre angle (foreshadowing) ; même preuve d'absence |
| 26 | Contrôle de continuité sur la réponse | **NON FAIT** | Rien n'inspecte la réponse générée ; la trace de retrieval nécessaire existe (`retrieval-trace.js`) |
| 27 | Horloge de l'histoire (labels calculés + rappel temporel) | **PARTIEL** | Labels relatifs **déjà hérités** (`story-time.js:34-66`, `eventbase-injection-core.js:27-33`, contre le plus récent daté du bloc) ; manquent l'en-tête « Now », `story_day` ordinal, parsing d'expressions, filtres de plage |
| 28 | Indices de présence + historique de croyances | **PARTIEL→livré (a)** (10 déc., merge `ed47c011`) | (a) `eventbase-presence-core.js`, `not_present` `eventbase-injection-core.js:87,141,256` ; (b) belief history : **non fait**, aucun champ |
| 29 | Fiche d'arc de personnage (traits stables + journal daté) | **PARTIEL** | Entity-Lore hérité a déjà `[Personality]` + `[Key events]` datés ≤15 lignes (`entity-lore-prompts.js:207,218`) ; manquent les lignes trigger→croyance→comportement, le catch-up append-only, l'injection compacte de scène |
| 30 | Détecteur de casse du cache de prompt | **NON FAIT** | `cached_tokens` lu pour les appels propres (`llm-provider-call.js`, `llm-call-report.js`) et pick LoreBase (`9106eaf9`) ; **aucune mesure du prompt principal**, aucun hash par bloc, aucun taux par fonction |
| 31 | Pré-recherche spéculative | **OBSOLÈTE — écartée volontairement** (9 déc.) | Décision du rapport (gain trop faible à l'usage visé) ; aucun code. À rouvrir seulement pour embedder distant lent |
| 32a | Réutilisation au swipe | **FAIT** (9 déc., `b4258326`) | `eventbase-search-reuse.js` (`src/shared/`), TTL 5 min (`:17,93`), oubli sur toute écriture/épingle/annonce ; limites ouvertes : changement de modèle **dans** un profil ST non vu (≤5 min), aucun trace d'inspecteur sur réemploi, chat au swipe non vérifié dans TauriTavern |
| 32b | Porte d'embedding avant routeur/planner | **NON FAIT** | Aucun journal d'étiquettes ni kNN ; le routeur StoryArc et le planner Agent tournent à chaque tour |
| 33 | Banc de rappel v2 (gold par provenance, attribution, stats appariées) | **NON FAIT** | Voir rang 20 ; l'infrastructure trace existe mais ne consigne pas l'absence au stade candidats |
| 34 | Audit de fidélité d'extraction par modèle | **NON FAIT** | Voir rang 20/23 ; `source_message_hashes` hérité rend la chose faisable, rien ne l'implémente |
| 35 | Garde-fou statistique des juges LLM | **NON FAIT — écartée par le vérificateur** | Jugée sans consommateur (aucun outil pairwise dans le produit) ; le reste utile (calibration du juge) reste à fondre dans l'idée 34 si elle naît |
| 36 | Essai de modèle d'embedding sur son propre chat | **NON FAIT** | Aucune collection temporaire ni comparateur ; bloqué par l'idée 33 |
| 37 | Extraction bufferisée par scène | **NON FAIT — écartée par le vérificateur** | Preuve jugée invalide (règle de frontière mal attribuée) ; le levier bon marché (fenêtre fixe plus grande) reste disponible via réglages existants |

**Hors annexe, livrés depuis :** effacement de route abandonnée (`05bce2b5`, spec `abandoned-route-memory`) — une suppression en fin de chat efface ses événements/épingles/liens avant la réponse suivante, gardes anti-résumé comprises ; et auto-sync des
nouveaux chats (`17e0b707`, défaut **off**) — création de collection au premier message d'un chat ≤4 messages. Ces deux idées ne figuraient pas dans les 37 ; la première corrige un vrai défaut de modèle append-only que les anciens rapports n'avaient pas isolé
(voir angles morts, §6.9).

### 6.6 Specs/plans `docs/superpowers/` — exécution

| Spec/plan | Statut | Commit de merge |
|---|---|---|
| Abandoned route memory | **FAIT** (9 déc.) | `05bce2b5` (fond `c2a182de`, gardes `8d2538ad`, `94292a5f`) |
| Current/earlier labels | **FAIT** (9 déc.) | `1f584c31` ; lot 1 : index sujets durci pendant lecture (`7b91b003`) |
| Event variety | **FAIT** (9 déc.) | `8809d5d3` (`ce0359fb`) ; motif inspecteur dédié `b499f052` |
| Swipe search reuse | **FAIT** (9 déc.) | `b4258326` ; ré-écritures verrouillées `b16b0f48` |
| Presence hints | **FAIT** (10 déc.) | `ed47c011` (`f99e1a41`) |
| Auto-sync new chats | **FAIT** (10 déc., défaut off) | `17e0b707` (`342f998e`) ; branche/checkpoint exclus `d2d31598` (port 4.1.27) |

### 6.7 Contradictions entre rapports et code / entre rapports — tranchées

Les contradictions ne sont jamais moyennées en silence. Chacune est tranchée ci-dessous au HEAD `59a0030d`.

- **C1 — « Rangs 1-5 faits » (travaux §5) vs « partiels » (Documentation complète/audits 01-02).** Les travaux déclarent rangs 1-5 et 7-13 « ✓ » sur la foi des commits Phase 0/1 ; les audits du 4 déc. montrent que ces correctifs laissaient des angles morts (Diagnostics 403, Core Facts sur `backends/`, Standard hors-shim). **Tranché : les audits avaient raison ; H0 (`09f43310`) a fermé les angles morts.** Le statut « fait » des travaux était prématuré pour les rangs 2, 3, 5 (nominaux seuls). **C'est la contradiction « rangs faits » signalée dans la commande de ce rapport : elle se résout en faveur des audits, pas des travaux.**

- **C2 — Collections retirées.** « Ne pas réactiver la purge » (`features and performance.md`, « Ce qu'il ne faut pas faire » : « c'est la doc qu'il faut corriger ») **contre** RAPPORT point 15 puis décision du 7 déc. : rebranchée comme chez VectFox Dev. Le code actuel suit la seconde politique (suppression au démarrage, sans demande). Politique destructrice assumée, irréversible, sans test du chemin de démarrage (point 15).

- **C3 — RRF k.** Le rapport de recherche (rang 15) présente Qdrant k=2 vs client k=60 comme un défaut à corriger ; le RAPPORT-AUDIT (mise à jour 7 déc.) constate que l'envoi de k=60 était un ajout exprès du shim (`09f43310`) contredisant la doc, et le retire. **Tranché : l'alignement (doc/constante) est fait ; l'A/B mesurée, elle, n'a jamais eu lieu.** L'alignement n'est pas une preuve de qualité (voir §7.5).

- **C4 — Story State défauts.** Audit 02 cite UI 2000/1000 contre fallback 1800/700 ; H0 aligne tout sur 2000/1000 (`index.js:463-464` = `story-state.js:46-47`). **L'ancien rapport est obsolète sur ce point.**

- **C5 — Schéma « 1.5 ».** Audits 03/Doc complète proposent un schéma 1.5 (key_quotes, valid_*, witnesses) ; le code (fork **et** amont Dev) est toujours en **1.4** (`eventbase-schema.js:53` des deux côtés). **Aucune migration de schéma n'a été commencée.**

- **C6 — « VectTauri n'a que le pick LoreBase mesuré en cache »** (audit 03 §1.2, juste le 4 déc.) vs l'extension lit `cached_tokens` pour **tous** ses appels LLM (`llm-provider-call.js:556` d'époque, toujours) : le rapport d'audit 03 sous-estime l'existant propre ; en revanche sa conclusion (rien ne mesure le prompt principal) reste exacte.

- **C7 — README JP/KR/ZH « plugin requis » : inexact au HEAD** (stubs sans plugin, §6.2) ; le rapport d'audit généralise à partir de l'ancien contenu VectFox. Le vrai reste est l'absence de traduction, pas une erreur.

- **C8 — « 0 correctif amont manquant » (4.1.9) vs points 13/14/20 hérités :** le rapport §2 conclut à la parité de contenu, mais les points 13 (antérieur au port), 20 (boost retiré amont, présent dans le shim) et 21 (ligne de log perdue au port) montrent que la parité fichier-à-fichier masquait des **régressions de port** déjà présentes à 4.1.9. La parité 4.1.27 n'a pas été re-mesurée par un audit indépendant dans ce corpus.

- **C9 — État des tests :** 292 fichiers/4527 tests (4 déc.) → 288/4464 (H0, après suppression des 6 tests legacy) → 300/4636 (9 déc.) → 305/4699 (lot 1, 10 déc.). Les comptes des rapports sont des instantanés ; aucun ne doit être cité comme l'état au HEAD sans re-mesure. Au HEAD, l'exécution réelle donne 306 fichiers passés / 1 sauté, 4733 tests passés / 6 sautés (§5).

### 6.8 Héritage VectFox : déjà corrigé amont, introduit par le fork, hérité non corrigé

**Bugs hérités déjà corrigés amont et correctement portés ou réimplémentés :**

- Suppression par hash sous tenant (plugin `qdrant-backend.js:1499-1509`) → point 1 : le shim l'avait cassé, le correctif fork **réaligne sur le plugin**.
- Index de payload tolérant (plugin : log + continue) → lot 1 (version fork plus stricte sur timeout).
- Annulation navigateur des routes search (plugin `6e9e1c55`, `browser-cancel.js`) → point 4 via `endedByAbort`.
- Redirections limitées à l'hôte propre (plugin `6bf3acce`) → point 5 seulement à moitié (fetch TauriTavern non prouvé).
- Collections propres recréées après suppression (plugin `d28e8b47`, Similharity 4.0.3) et échecs Qdrant remontés au client (`1118d29f`, 4.0.5) → portés en 4.1.19 (`a0cf89dc`).
- Édition d'événement par identité stable (Dev : `eventPointHash`/`writeEventText`) → rang 4 déjà réglé amont.
- Exécutions minutées/cancelables (Dev 4.1.x, `timed-run`) → points 13/14/16 et bornes du reply step.
- Stop sans nouvel appel + file équitable (Dev 4.1.20-27 `d5883ed0`, `56253c21`) → adaptés `b65ed6fc`, `6afa8726` ; **aucun correctif amont 4.1.20-27 ne touche les points 1-22** (vérifié par sujets de commits `0114092c..vectfox/Dev`).

**Bugs introduits par les ajouts/adaptations (pas dans VectFox amont) :** adaptation shim (points 1, 3, 12, payload-index bloquant, hash FNV, boost mots-clés fantôme point 20, RRF k=60 envoyé, signal « à l'envers », PATCH latent) ; ajouts propres (Last
Retrieval cassé P0-1, cache embeddings homonyme point 6 et claims P1-4, caches StoryArc/Core Facts points 7-11, Story State tag figé P0-3 et curseur point 17, miroir LLM mort point 18, pagination C9 `measurePageCoverage`, cap search-pieces 2+2 d'origine) ;
phase perf (course IDF sans génération avant P1-5). Le pattern est constant : **le modèle amont est sain, le déploiement porté (shim) et les modules propres portent presque tous les défauts confirmés.**

**Bugs hérités non corrigés ni amont ni fork :** scans 50 000 (Dev garde `LIST_WHOLE_COLLECTION`), dédoublonnage Core Facts hors chemin normal (point 13, né de la jonction mais non signalé amont faute de Core Facts), absence de
budget/verbatin/supersession/harnais (manques de modèle, pas des bugs), issue amont #21 (append inter-chats) toujours ouverte côté fork par les collections par chat.

### 6.9 Angles morts : sujets que les anciens audits n'ont jamais couverts

1. **Aucune exécution dans TauriTavern, jamais.** Tous les rapports le déclarent ; les contrats hôte réels (`/api/vector/*`, `__TAURITAVERN__.http.fetch`, CSP/`connect-src`, `GENERATE_AFTER_DATA`, la forme du chat au swipe) restent **non vérifiés**. `check:host-imports` et `check:profile-request-signal` sont en SKIP faute de checkout voisin — l'angle mort est structurel, pas un oubli ponctuel.
2. **Sécurité au-delà de la redaction de clés** : injection de prompt via le contenu des chats/lorebooks dans les appels d'extraction/pick (aucun ancien rapport ne traite la surface), XSS dans les visualiseurs (Chunk Visualizer, page StoryArc, inspecteur) au regard du contenu d'événement, supply chain des vendors (`force-graph-1.52.0.min.js`, jieba WASM, tiny-segmenter — jamais audités, exclus du lint ; le jieba CDN est traité en S1 §4), modèle de menace des clés en clair dans le store d'extension et des textes envoyés aux fournisseurs d'embedding distants (brouillons inclus si la pré-recherche revenait).
3. **Opérations destructrices et réversibilité** : purge des collections retirées au démarrage, effacement de route abandonnée, compactage, import/remplacement de collection — aucun journal d'audit ni undo généralisé ; les anciens rapports notent le risque sans auditer les chemins d'erreur partielle (un vidage qui échoue en cours ne fut corrigé que pour l'index sujets, lot 1).
4. **Multi-instance / multi-appareils** : caches en mémoire à TTL borné seulement, file d'écriture par collection dans un seul onglet, journal de changements Qdrant — la cohérence entre deux fenêtres ou un Qdrant partagé n'est traitée que par les TTL. Non couvert.
5. **Accessibilité, tactile, i18n produit** : GUI-DNA est testé visuellement par construction, mais les anciens rapports ne couvrent ni lecteurs d'écran/clavier au-delà des tests existants, ni les traductions UI (prompts en 6 langues, interface FR/EN, JP/KR/ZH en stub), ni l'usage mobile long (une page courte corrigée en 4.1.9 n'est pas un audit mobile).
6. **Coût et quotas des jobs d'arrière-plan** : les limites de débit par connexion et la file équitable sont arrivées en 4.1.19 sans que les anciens rapports modélisent le coût cumulé extraction+liens+Entity-Lore+Story State par chat long, ni un budget d'appels « au repos ». La note 09 (§8) comble ce trou ; la note 02 le quantifie (§8.2).
7. **Interactions avec l'écosystème d'hôte** : directives OOC / Guided Generations (citées en table par l'audit 03, jamais auditées en code), MVU/MVU-preset dans le texte de recherche (après les rapports), World Info toujours actif en parallèle de LoreBase (double déclenchement), groupes multi-cartes et changement de persona en cours de chat.
8. **Qualité des modèles sur la durée** : dérive de calibration de l'importance, stabilité des scores d'extraction entre modèles, CJK (tokenizers couverts fonctionnellement, jamais la qualité de rappel par langue), modèles raisonneurs face aux JSON stricts des liens/picks (le `balanced JSON` de P2-2 est un pansement, pas une mesure).
9. **Sauvegarde/restauration bout-en-bout** : l'export existe, mais aucun rapport n'a audité un cycle export→suppression→import dans l'hôte réel ni la compatibilité des collections partagées ; les correctifs d'import 4.1.27 (`94599d29`, `cf908b08`) montrent que le sujet était vivant et non couvert.
10. **Licence et provenance** : AGPL VectFox, CC BY-NC d'un modèle cité en note, vendors — aucun ancien rapport ne traite les obligations de redistribution du fork. Voir §6.12 (incohérences AGPL/GPLv3/MIT affichées, **non tranchées**).

### 6.10 Top restes à faire hérités (synthèse de la note 05)

1. **Point 5** — prouver dans TauriTavern que le fetch natif (`__TAURI__` **et** `__TAURITAVERN__`) refuse les redirections cross-hôte pour la clé Qdrant ; sinon, refuser le repli avec clé. Seul point « incertain » du rapport toujours ouvert à gravité potentiellement haute.
2. **Banc de rappel (rang 20 / idée 33)** — débloque A/B RRF (rang 15), tuning de fusion (idée 16), essai d'embedding (idée 36) et toute mesure des idées suivantes ; infrastructure trace déjà là.
3. **Budget de tokens du bloc (rang 16)** — les cinq blocs injectés n'ont toujours aucun allocateur commun ; le commentaire « no hard budget » est toujours dans le code.
4. **Supersession stockée + registre de fils (rang 18, idées 18/20/25)** — chantier schéma 1.5 commun ; les étiquettes et indices de présence livrés en sont les readouts, pas le mécanisme.
5. **Verbatim `key_quotes` + résolution fenêtre source (rang 17 / axe 3)** — jamais commencé.
6. **Extraction consciente de la mémoire (idée 5)** — gain sans appel supplémentaire, toujours absent.
7. **Écarts shim latents** : signal « à l'envers » et `PATCH /text` sans tenant (contrats à aligner sur le plugin avant qu'un appelant les expose), URL Qdrant sans clé (décision à rouvrir ou assumer en doc).
8. **Limites connues des livraisons déc. 9-10** : espaces internes des noms (labels), numérotation StoryArc, NaN et type `other` (variety), modèle intra-profil et absence de trace (swipe-reuse), détection de présence limitée à la collection du chat — toujours présentes au HEAD.
9. **Tests manquants** : recopie d'épingles de branche bout-en-bout (point 2), chemin de démarrage des collections retirées (point 15), boutons Story State (point 17) — le code est fait, la preuve manque.
10. **Docs restantes** : README JP/KR/ZH en stubs, image orpheline de 1,8 Mo.
11. **Scans 50 000 résiduels et payload complet par défaut (rangs 6/9, P2-1)** : cache et filtres faits, mais lectures entières et `with_payload: true` par défaut subsistent, côté fork comme côté amont.
12. **Qdrant-only structurel (axe 8)** : rien n'a bougé ; sans backend hybride (WebView ou Rust), quatre fonctionnalités phares restent inaccessibles sans Qdrant externe.

**Régressions :** aucune régression majeure détectée au HEAD sur les items fermés (le merge 4.1.27 ne touche pas `builtin-qdrant.js` hors index/lot 1 ni les caches corrigés ; le périmètre 4.1.20-27 est import/fork/liens/Jev/Stop). Deux zones à surveiller
plutôt qu'à déclarer régressées : le chemin `PATCH /text` latent (§6.1 Shim-D) dont le contrat a changé avec la fusion du tenant dans l'insertion, et le repli fetch natif (point 5) dont le second fournisseur (`__TAURITAVERN__`) n'a jamais été prouvé.

**Idées de l'annexe jamais implémentées qui valent encore le coup (tri de la note 05) :**

1. Extraction consciente de la mémoire (idée 5) — levier sans appel supplémentaire, encore ouvert ; pré-requis doux : ne pas casser les fenêtres parallèles (8 à la fois).
2. Registre de fils/promesses (idées 20/25 fusionnées) — données déjà extraites (`open_threads`), coût nul hors prompt ; à construire **avec** l'idée 18.
3. Supersession stockée (idée 18 / rang 18 / axe 4) — les étiquettes sont le readout sans le write-side ; reste le chantier schéma 1.5.
4. Banc de rappel v2 (idée 33 / rang 20) — pré-requis de tout le reste.
5. Story State en patches delta (idée 17) — zéro appel en plus, corrige l'érosion par réécritures ; Story State est injecté à chaque tour.
6. Porte de recherche sans LLM, version conservatrice (idée 12 restreinte) — ne garder que « deep seulement si signal passé », jamais « continue » silencieux.
7. Aliasing côté écriture (idée 4 version requête) — réutiliser `entitySearchText` hérité sur le chemin normal : coût quasi nul.
8. En-tête canonique post-fusion dans l'embed (idée 9 réduite).
9. Audit d'extraction (idées 23/34 fusionnées) — utile avant de choisir un modèle d'extraction bon marché ; doit naître avec le garde-fou juge (idée 35 réduite).
10. File de maintenance dédoublonnage-seul (idée 22, manuel d'abord).
11. Contrôle de continuité (idée 26) et dérive de personnage (idée 24) — valeur RP réelle mais un appel par réponse/tour ; seulement après le banc de rappel, en opt-in strict.
12. Détecteur de casse de cache prompt (idée 30) — refait par hachage **par bloc** (le vérificateur avait corrigé le mécanisme : l'intercepteur ne voit pas les blocs `setExtensionPrompt`).

À ne pas rouvrir sans preuve nouvelle : pré-recherche spéculative (31, écartée), extraction par scène (37, écartée, preuve invalide), garde-fou juge isolé (35, sans consommateur), HyDE isolé (13, seulement en champ du planner Agent existant), PageRank (1,
preuve NarrativeQA quasi nulle — à mesurer d'abord sur le banc).

### 6.11 Dette de fork : divergence avec upstream, coût de re-port, risque de fix amont non porté

**État au moment de l'audit (preuves locales, notes 05 et 07) :**

- Pointe `vectfox/Dev` locale = `805771b3` (4.1.27) = exactement la base revendiquée ; merge `59a0030d` vient d'intégrer 4.1.20→4.1.27 « adapted to vecttauri ». **Dans les refs fetchées localement, aucun commit amont n'est actuellement en retard.** Date du dernier fetch réseau : **non vérifiée** (aucun `git fetch` pendant cette mission).
- Merge-base `HEAD ↔ vectfox/Dev` = `ad974975 chore: bump VectFox to 3.6.276` ; depuis cette base, **213 commits** côté Dev et **298 commits** côté VectTauri. L'historique n'est donc pas linéairement mergeable : le portage se fait par vagues explicites, pas par merge amont continu.
- Vitesse amont observée localement : 4.1.21→4.1.27 en deux jours (8-11 déc. 2026) — les vagues doivent être fréquentes sous peine de retard rapide (inférence des dates locales).

**Coût de re-port, par type (inférences des notes 05/07) :**

- vague mineure typique : **M** (branche `port/vectfox-dev-X.Y.Z` + adaptation renommage collections/textes, clé `vecttauri`, seam transport + tests) ;
- vague touchant le schéma (ex. 4.0.0 : schéma 1.4 + parité Similharity 4.0.0) ou le plugin : **L** ;
- vague docs/petits fixes (ex. 4.1.10-11, un commit `52bd723f`) : **S**.

**Fichiers chauds identifiés par les vagues passées :** transport intégré/shim (sécurité des requêtes, ordre d'écritures — un retard y est un risque sécurité, pas seulement fonctionnel), collection-export/import (hash/vecteurs), StoryArc liens, LoreBase
keys/vectors, file d'appels/Jev.

**Surface propre qui s'épaissit :** Story State, Core Facts, Last retrieval, presence hints, event variety, swipe-reuse, repairs H0/Phase0/Phase1 se branchent sur les mêmes modules que l'amont (retrieval, injection, collections) → chaque portage futur doit
arbitrer des conflits sémantiques, pas seulement textuels.

**Risque que l'upstream ait déjà fixé un bug hérité :** à ce jour, **aucun commit amont 4.1.20-27 ne corrige les points 1-22** (vérifié §6.1). Mais le risque est structurel pour les bugs hérités non corrigés (BM25 TF 01-2, corpus-IDF 01-4, scans 50 000,
`LIST_WHOLE_COLLECTION`) : avant de « recommander » un fix local, vérifier `vectfox/Dev` courant — si l'amont a fixé, re-porter plutôt que réimplémenter. Règle retenue pour la roadmap (§12) : à chaque vague, fetch + comptage `HEAD..vectfox/Dev`, checklist de
parité Similharity séparée des features, ledger README mis à jour (pratique déjà observée, README l. 949-978).

**Filet existant et ses limites :** remote `vectfox` configuré ; journal de portage README servant de ledger ; tests `credential-safety`, graphe d'imports, `host-imports`/`profile-request-signal` — mais ces deux derniers sont ignorés sans checkout voisin
(SKIP, §5) et Playwright exige une instance TauriTavern : le filet est **partiel hors environnement TauriTavern**.

### 6.12 Provenance en trois objets : (a) VectFox KritBlade → (b) VectTauri lunarcadedigital → (c) Samsli69 ce dépôt

**Trois objets distincts, à ne jamais confondre sous le seul nom « VectTauri » :**

| | **(a) VectFox — KritBlade** (amont originel) | **(b) VectTauri préexistant — lunarcadedigital** | **(c) Ce dépôt — Samsli69/VectTauri** (audité ici) |
|---|---|---|---|
| Dépôt | https://github.com/KritBlade/VectFox | https://github.com/lunarcadedigital/VectTauri | https://github.com/Samsli69/VectTauri (« forked from lunarcadedigital/VectTauri ») |
| Remote local | `vectfox` | `upstream` | `origin` |
| Rôle | Projet mère : extension mémoire SillyTavern (EventBase/StoryArc/LoreBase/AgentMode/Qdrant + plugin serveur Similharity), lui-même fork de VectHare (Coneja Chibi) | Première adaptation TauriTavern : Similharity intégré on-device, moteur Rust `/api/vector/*` (redb+candle) revendiqué | Fork publié du précédent, rebasé sur VectFox alpha puis porté par vagues jusqu'à 4.1.27 |
| Version manifeste | `4.1.27`, `similharity_minimum_version: 4.0.0`, auteur « Kritbalde » [sic], interceptor `vectfox_rearrangeChat` | `1.1.0`, auteur « Lunarcade Digital », **sans** champ `similharity_minimum_version`, interceptor `vecttauri_rearrangeChat` | `2.0.0`, auteur toujours « Lunarcade Digital », `similharity_minimum_version: 4.0.0`, homepage Samsli69 |
| Pointe locale | `vectfox/Dev` = `805771b3` (4.1.27, 11 déc. 2026) ; plugin Similharity `1118d29f` (4.0.5) | `upstream/main` = `b05d7b9f` (18 nov. 2026) ; `upstream/experimental` = `06515726` (18 nov. 2026) | `main` = `59a0030d` (11 déc. 2026), aligné `origin/main` |
| Arborescence | `src/` (features), `Doc/` riche, README EN/ZH/JP/KR | **Pas de `src/`** : `core/*.js` (~60 modules, schéma **1.3**), `backends/`, `providers/`, `utils/`, `ui/*.js`, entrée racine `index.js` ; `package.json` = `vitest run` seul | `src/` alignée amont ; anciens dossiers racine (b) supprimés (48 fichiers, lot H0) ; `vecttauri-research/` présent |
| Schéma EventBase | **1.4** | **1.3** (`core/eventbase-schema.js:49` chez (b)) | **1.4** (port 4.0.0 de (a)) |
| Licence affichée | AGPL-3.0 (page) / « GPLv3 » en crédits README — incohérence | Badge AGPL-3.0 mais section README « MIT License » — incohérence à ne pas trancher sans lire les LICENSE (**non vérifié**) | README l. 989 : GPLv3, voir LICENSE (**non vérifié au-delà**) |

**Historique de provenance a → b → c (vérifié par git local) :**

1. **a → b** (lunarcade, ≤18 nov. 2026) : VectFox alpha adapté à TauriTavern — suppression du plugin Node au profit d'un shim WebView (`utils/builtin-*`), vecteurs hôte redb, clés en coffre local, et les ajouts RP : **Story State** (né sur `experimental` : `11339e87`, `965cad83`, `b1d5ea52`), **Core Facts épinglés** (`dc2aa649`, cache `53f4d9b7`), **inspecteur de recherche** (`f2763270`, devenu « Last retrieval »), Search Debug, miroir de config LLM mobile (`ce38e817`), backup model d'extraction (`88d95a51`, `211617fd`), mode indonésien/Sastrawi (`9b00d8ae`, `1234841c`), providers Electron Hub/Custom (`bec550b5`), reprise de vectorisation interrompue (Resume). Qdrant y est encore servi par l'ancien `backends/` + lecture de clé historique : le shim Qdrant REST complet n'y existe pas sous la forme `builtin-qdrant.js`. (b)-main reste sur le schéma 1.3 et l'arbre `core/` ; Story State/Core Facts/inspecteur vivent d'abord sur `experimental`.
2. **b → c, le rebase** (`2a175113`, 28 nov. 2026, auteur sam) : « rebase VectTauri onto VectFox alpha with in-app Similharity » — intégration de l'arbre `src/` de (a) (StoryArc, LoreBase, Entity-Lore, API publique, GUI-DNA) en **gardant les ajouts de (b)** (transport intégré, Qdrant direct, Story State, Core Facts, Last retrieval) déménagés en `src/features/vecttauri/` + `builtin-*.js`, et **en conservant transitoirement l'ancien arbre `core/`+`backends/`+`providers/`+`utils/` de (b) encore importé par les modules déplacés** — c'est exactement l'angle mort P0-2 (48 fichiers runtime hors lint/knip/depcruise), créé par ce rebase, puis supprimé en H0.
3. **c suit (a)** : ports 4.0.0 (`78354f06`), post-4.0.0 (`d2d1c4a6`), réparations Phase 0/1 (`de0d3630`…`026f7b39`), **H0** (`09f43310`, `1784db30`), puis 4.1.9 (`1d21d3a9`→`1d14e3a9`), 4.1.11, 4.1.19 (`9cf85a31`), 4.1.27 (`59a0030d`), avec correctifs propres des 7-11 déc. (points 1-22, lot 1, groupe A, route abandonnée, auto-sync nouveaux chats).

**Divergence (c) vs (b) au HEAD :** `upstream/main` est un ancêtre direct de HEAD (merge-base = `b05d7b9f` lui-même) : **0 commit** de (b) absent de HEAD, **1 854 commits** HEAD devant (1 918 affichés, historique hérité inclus). `git diff --shortstat
upstream/main..HEAD` : **865 fichiers, +158 847 / −79 126 lignes**. (b) est figé au 18 nov. 2026 dans les refs locales fetchées ; (c) ne « suit » plus (b) du tout — surveillance inutile, sauf après un nouveau `git fetch upstream`. Features (b) **backup model,
indonésien/Sastrawi, Search Debug** : introuvables dans `src/` ni README de HEAD au grep local — donc abandonnées ou renommées pendant le rebase (**non vérifié** au-delà du grep : un renommage silencieux resterait indétecté). En revanche **Electron Hub**
survit dans le shim (`builtin-embedding.js`, `standard.js`, `builtin-qdrant.js` au grep local).

**Attribution des findings à leur origine réelle (synthèse) :**

| Finding | Hérité de (a) VectFox | Hérité de (b) lunarcade | Propre à (c) Samsli69 / jonction révélée par (c) |
|---|---|---|---|
| Point 1 (delete LoreBase), 3 (cache insertion), 4 (shim bloqué), 5 (fetch natif), 12 (purge), index payload, hash FNV, PATCH latent, signal inversé, RRF k=60 envoyé | Non — le plugin (a) est correct sur ces routes | Non — (b) n'a pas ce shim Qdrant | **Oui** : shim complet créé au rebase ; correctifs = réalignement sur le plugin (a) |
| Point 2 (épingles branche/re-read) | Fork/replacement (a) | Core Facts/pins (b, `dc2aa649`) | Jonction non branchée au rebase — défaut **b×a révélé par c** |
| Points 6, 7, 10 (caches embeddings/StoryArc) | — | Cache Core Facts (b, `53f4d9b7`) pour le point 11 | **Oui** : cache embeddings Phase 1 (`eb8e65c6`) et cache StoryArc H0 créés dans (c) |
| Point 11 (cache Core Facts dégradé) | — | **Oui**, cache de (b) conservé tel quel | Conservé, puis borné (`c114f69c`) |
| Point 13 (double injection) | StoryArc/Agent (a) | Core Facts (b) | Jonction ; « antérieur au port » = déjà présent dans l'arbre (b)-rebasé |
| Point 14 (Summarizer sans signal) | **Oui** (fichier a) | — | Infrastructure `timed-run` (a 4.1.x) branchée en c |
| Point 15 (collections retirées) | Comportement (a) | (b) désactivait la purge pour préserver les données | Module cassé au rebase, politique re-tranchée en faveur de (a) le 7 déc. |
| Point 17 (curseur Story State), P0-3 (tag figé, éditeur orphelin) | — | **Oui** : Story State né chez (b) (`965cad83`) | Conservé au rebase ; corrigé en c (`acb1abf3`, H0) |
| Point 18 (miroir LLM mort) | — | **Oui** : miroir mobile de (b) (`ce38e817`) | Supprimé en c (`add04624`) |
| Point 20 (boost mots-clés du shim) | (a) l'avait retiré | **Oui** : « hybrid keyword boost » (b, `d8fa4bc7`) | Conservé par le shim de c jusqu'au retrait du 7 déc. |
| P0-1 (Last Retrieval clé UUID) | — | Inspecteur né chez (b) (`f2763270`) avec clé **cohérente** | **Oui** : divergence introduite par le rebase/port en c |
| P0-2 (arbre racine 48 fichiers) | — | Arbre `core/` de (b) | **Oui** : créé par le rebase c qui l'a gardé importé depuis `src/` ; supprimé en H0 |
| P0-4/P1-1 (clé Qdrant), P1-3 (Standard hors shim) | — | Coffre local et pont redb nés chez (b) | **Oui** pour les angles morts : (b) n'avait pas le shim Qdrant complet ; `7ff1d31b` et H0 sont des créations de c |
| P1-2 (auto-pin mort, dédup, défaut max) | — | Mécanismes Core Facts de (b) perdus au rebase | Régression de rebase en c, restaurée en H0 |
| P1-4 (double cache, override, single-flight) | — | — | **Oui** (Phase 1 de c) |
| P1-5 (course IDF) | Passe IDF (`corpus-stats`) de (a) | — | Tranches sans génération ajoutées en c (`4c97c804`) |
| P1-6 (`measurePageCoverage`) | — | — | **Oui** : pagination créée en c (`9043d433`) |
| P2-1 (scans 50 000), rang 6 | **Oui** (a garde encore le scan) | (b) idem via `core/` | Filtres/cache ajoutés en c, scans résiduels communs a+b+c |
| Rangs 1-3 (Standard sans vecteurs, clé, transformers), rang 5 (diagnostics plugin) | Déploiement plugin de (a) | Pont `/api/vector/*` et shim Standard de (b) | Défauts de jonction shim/rebase en c ; nominaux corrigés Phase 0, angles morts en H0 |
| Rang 4 (édition perd l'identité) | Issue (a) #19, corrigée amont par `eventPointHash` | — | Déjà réglé dans le port 4.0.0 de c |
| 01-1 (rerank natif RRF) | Design formule natif (a) | — | **Oui** : builtin `sam e449a2b0`, actif par défaut en c |
| 01-2, 01-4, 01-5, 01-6 (BM25 TF, corpus-IDF, coercition, récence) | **Oui** (LeviTheWeasel/KritBlade) | — | Inchangés par le rebase |
| B1 (template extraction), B4-B6, B8, B11 (coûts) | **Oui** (VectFox) | Fenêtre 2 msgs : défaut commun | Amplification par `skipCache`/défauts en c |
| M1-M3, M7, M9-M11, F1-F3, F5-F6 (backends) | Non (plugin correct) | Non (pas de shim Qdrant complet) | **Oui** : shim `builtin-*` créé en c |
| S1 (jieba CDN) | **Oui** (tokenizer amont) | — | Inchangé |
| S2-S5 (clés WebView, monkey-patch fetch) | Non (clés serveur ST) | Idée du coffre local née chez (b) | **Oui** : implémentation complète en c |
| Story State, Core Facts, Last retrieval, présence, variété, swipe-reuse | — | Story State/Core Facts/inspecteur nés chez (b) | **Oui** : développés/structurés en c ; présence/variété/swipe-reuse créés en c (9-10 déc.) |

**Ce qui resterait à prouver pour (b) :** (b) **est** vérifiable localement (refs `upstream/*` fetchées, arbres interrogés par `git show/ls-tree/grep`). Resteraient seulement à prouver : l'état réel côté GitHub si le remote local n'a pas été fetché depuis le
18 nov. 2026 (un `git fetch upstream` suffit), et le comportement runtime de (b) (jamais exécuté non plus). Ce qui n'est pas vérifiable pour (b) est dit explicitement ci-dessus : licences applicables (fichiers LICENSE non lus en détail), sort exact
backup-model/indonésien/Search Debug (grep négatif seulement), lien éventuel entre l'issue lunarcade #2 (404 Qdrant Cloud, 24 nov. 2026) et les correctifs Qdrant Cloud du lot H0 côté c : plausible, **non vérifié** (aucune mention croisée lue), date/auteur du
fork GitHub `Samsli69 ← lunarcadedigital` au-delà de l'affichage de la page : non vérifiés, activité (b) postérieure à `b05d7b9f` au-delà des refs fetchées : non vérifiée.

> **Encadré — Verdict de la section 6.** Sur 22 points d'audit : 19 FAIT, 1 PARTIEL assumé (point 5), 1 FAIT par suppression (18), 1 FAIT par retrait (20) — plus 2 écarts shim latents NON FAIT (signal inversé, PATCH tenant). Sur 21 leviers : les rangs 1-15
> sont faits ou partiels ; les rangs 16-21 (budget, verbatim, supersession, curation, banc, saga) sont NON FAIT et forment le vrai reste. Ne recommande jamais de refaire du fait : la roadmap (§12) part de ce reste.

## 7. Choix algorithmiques : formules reconstituées, limites, alternatives

### 7.1 Schéma d'ensemble — trois voies A1/A2/A3 + rerank EventBase

Routage : `src/features/vector-backend/vector-api.js:756-759` (`hybridSideOf`), `:828-865`.

| Voie | Déclencheur | Univers candidats | Fusion | Score transmis au rerank |
|---|---|---|---|---|
| A1 Standard+BM25 | backend sans `supportsHybridSearch`, ou `keyword_scoring_method='bm25'` | dense ANN seul, sur-échantillonné | somme pondérée 0,5·cos + 0,5·BM25/max (codée en dur) | `vectorScore` = cosinus d'origine |
| A2 Standard+Hybrid client | `keyword_scoring_method='hybrid'` (`src/index.js:204`) | dense ANN seul, sur-échantillonné ×3 | RRF k=60 ou pondéré min-max | score synthétique re-trié |
| A3 Qdrant natif | `supportsHybridSearch()` + `hybrid_native_prefer!==false` (`src/index.js:253`) | dense et sparse sur toute la collection, prefetch ×4/jambe | RRF serveur k=2 (shim builtin) | cosinus (plugin) ou formule (rerank natif ≥1.13) |

**Point souvent manqué :** pour EventBase, `keyword_scoring_method` global est forcé à `'bm25'` par défaut (`src/features/eventbase/eventbase-search.js:26-32`). Donc sur Standard, EventBase tourne en A1, pas A2, sauf réglage caché absent des défauts de
`src/index.js`. Le rerank EventBase s'applique ensuite dans les trois voies, avec des sémantiques de score différentes selon la voie — source majeure d'incomparabilité A1/A2/A3 (voir 01-9).

Pipeline EventBase complet (`eventbase-retrieval.js:7-17,641-925`) : double requête (dernier message + contexte complet, découpés en pièces) → fusion par identité (max score) → filtre importance → rerank pondéré → dédup quasi-doublons → filtre contexte récent
→ dédup Core Facts → variété par type → top-K (défaut 10, `src/index.js:343`).

### 7.2 Tokenisation : deux implémentations qui divergent

**Ingest — `tokenize()` (`bm25-scorer.js:339-386`) :**

1. extraction des spans segmentés via `CJK_SPAN_RE` (Han/Kana/Hangul/thaï/lao/myanmar/khmer, `script-segmentation.js:18-24`) ;
2. latin : `toLowerCase()` → `[^\p{L}\p{M}\p{N}_\s]` remplacé par espace (`script-segmentation.js:45`, accents préservés) → split → `length ≥ 2` ;
3. concaténation CJK (exemptés du filtre longueur) ;
4. stop-words selon les locales du mode tokenizer de la collection (`stopLocalesForMode`, `language-modes.js:19-26,38`) ;
5. Porter stemmer maison si `len>3` et non-numérique (bm25-scorer.js:376-382) : simplifié (étapes 1a/1b/2/3 + `e` final approximatif, pas d'étape 5, mesure `vcCount` estimée :306-317), cache 10 000 entrées, éviction FIFO présentée comme LRU (:320-324). Appliqué à toute langue latine : règles anglaises (`[aeiou]` seulement) = bruit sur français/espagnol/allemand ;
6. dédup par défaut (`[...new Set]`, :385) — sauf encodeur sparse (`dedupe:false`).

**CJK — trois segmenters + replis :**

- Intl.Segmenter (défaut) : segmenter caché par locale (`script-segmentation.js:48-84`). « run-merging » (bm25-scorer.js:777-809) : segments d'1 caractère consécutifs fusionnés en un token (préserve les noms propres inconnus), un caractère seul en fin de span après des mots connus est jeté (ex. 村 de 漁港村).
- Fallback bigrammes chevauchants si pas de Segmenter (:821-828) : 聚餐问候 → [聚餐, 餐问, 问候].
- Jieba simplifié : chargé depuis un CDN (`https://cdn.jsdelivr.net/gh/cxumol/jieba-wasm-html@gh-pages/...`, :36,72-100), spans kana exclus (:897-903). Échec → repli silencieux Intl. **C'est S1 (§4.4).**
- Jieba TW vendorisé (`src/vendor/jieba/` : wasm 3,8 Mo + dict.txt 4,0 Mo), chargement paresseux 5 étapes, timeout dict 30 s (bm25-scorer.js:43-45,107-192).
- TinySegmenter vendorisé (`src/vendor/tiny-segmenter-0.2.0.js`, en-tête « 0.1 », CRF en dur), routé sur spans kana en mode `tiny_segmenter` (:914-921).

Verrouillage : mode tokenizer figé dans la collection Qdrant à la première écriture (sentinelle lue par `tokenizer-lock.js:75-96`) ; changement = revectorisation. Mais ce verrou ne vaut que pour A3 : en A1/A2, `tokenize()` utilise l'état global
`cjkTokenizerMode` (`src/index.js:674-690`), sans contrôle par collection. Et le sentinel lui-même a le défaut M2 en multitenancy.

**Requête A1/A2 — `extractQueryKeywords()` (`query-keyword-extractor.js:27-121`) ⚠️ divergence majeure :**

- Que les locales stop-words du mode (:28) ; segmentation CJK toujours Intl.Segmenter (:39-54), jamais Jieba/Tiny. En mode jieba/tiny, les tokens requête A1/A2 ≠ tokens indexés (ingest via `tokenize()`), alors qu'en A3 la requête sparse repasse par `tokenize()` (`sparse-vector-encoder.js:52-58`).
- Latin via `LATIN_TOKEN_RE = /[\p{L}\p{M}][\p{L}\p{M}\d'_-]{2,}/gu` (`script-segmentation.js:36`) : minimum 3 caractères, apostrophe/tiret/underscore conservés dans le token, alors que `tokenize()` découpe (`l'épée` → requête `l'épée` vs index `épée`, `l` jeté). Nombres purs exclus de la requête, conservés à l'index.
- Budget mots-clés fréquentiel : niveaux 30/50/70 (:10-14, défaut `balance`=50, `src/index.js:221`) ; budget « ancre » CJK = 15 sur 240 premiers caractères, reste au contexte, +10 latin si CJK sature (:80-111) ; fréquence d'ancre latine recountée dans le total (:103-106, boost implicite ×2 non documenté).
- CJK : seuls les segments ≥2 caractères comptent (:44) — un nom CJK d'1 caractère est perdu en requête, conservé à l'index.

**Limite théorique :** BM25 suppose le même espace de tokens des deux côtés ; ici trois espaces coexistent (index `tokenize`, requête A1/A2 `extractQueryKeywords`, requête A3 `tokenize`). Toute mesure de qualité BM25 est confondue par le tokenizer.

### 7.3 BM25 client (A1/A2) — formule exacte

« BM25+ » dans `bm25-scorer.js` :

- `k1=1.5`, `b=0.75`, `delta=0.5` (:30-32 ; réglables `src/index.js:207-208`, mais lus via `settings.bm25_k1 || 1.5` dans `vector-api.js:949` → k1=0 impossible). `sublinearTf=true`, `coverageBonus=true` par défaut (:464-465).
- TF : `tf' = ln(1+tf_brut)` (:581). Mais `indexDocuments` tokenise avec `dedupe=true` par défaut (:520) ⇒ tf_brut vaut 1 pour presque tout terme en A1 ; saturation k1 inopérante. Seul le `fieldBoosting` A2 réinjecte des répétitions (titre ×4, tags ×4, :502-517, dans le TF mais pas dans la longueur du document :522-528). **C'est 01-2, confirmé indépendamment par les agents 01 et 10.**
- IDF (:430-438) : `idf(t) = max(0, ln((N−df+0,5)/(df+0,5))) + 0,5`. Pas le BM25+ canonique (où δ s'ajoute au terme TF) : δ=0,5 devient un plancher d'IDF — tout terme présent dans >50 % du corpus a le même IDF 0,5, discrimination entre termes fréquents écrasée.
- Score (:586-599) : `Σ_t idf(t)·tf'(t)(k1+1)/(tf'(t)+k1·(1−b+b·dl/avgdl))`, × `(1 + 0,1·matched/|Q|)` (coverage bonus proportionnel, pas binaire comme le commentaire le prétend).
- Normalisation A1 (`applyBM25Scoring`, :716-727) : `normBM25 = bm25 / max_du_batch`, puis `combiné = 0,5·vecteur + 0,5·normBM25` (poids codés en dur `vector-api.js:951-952`). Normalisation par max du batch : sensible au candidat extrême, non comparable entre requêtes. Score vecteur supposé [0,1] sans re-normalisation (:723-724) — faux si cosinus négatif ou scores synthétiques.

**IDF corpus complet (`corpus-stats.js`) :** défaut ON (`src/index.js:218`). Premier usage par session : fetch jusqu'à 10 000 chunks, tokenisation dédoublonnée → df, N, avgLen (:58,193,227-268), tranches 250 chunks/40 ms (:67-68). Coût documenté : ~674 ms pour
1 394 chunks (`src/index.js:214-215`). Limites :

- silencieusement `null` sans plugin → repli IDF local sur ~100 candidats ANN, où les termes rares du cluster paraissent communs (`hybrid-search.js:203-217`, `vector-api.js:934-946`) ;
- `N = items.length` inclut les chunks vides sautés, `avgLen` divisée par ce N ⇒ longueur moyenne sous-estimée (corpus-stats.js:264-268) ;
- rebuild complet à chaque invalidation (lazy), jamais incrémental ;
- troncature silencieuse à 10 000 et scan non annulable (01-4).

**Recoupement agent 01 / agent 10 :** les deux agents voient indépendamment la TF détruite (01-2) et le corpus-IDF tronqué (01-4). Ce sont des **confirmations indépendantes**, pas une reprise.

**Champs mélangés :** le « document » BM25 EventBase = texte d'embedding entier (`eventbase-schema.js:310-322` : `[type] résumé`, TIME, CAUSE, RESULT, CHARS, LOCS, ITEMS, KEYS, THREADS), auquel A2 ajoute titre (`entryName`) et tags (`keywords`) en ×4
(`hybrid-search.js:184-191`). Les concepts sont fusionnés dans `keywords` avec dédup insensible à la casse (`eventbase-schema.js:260-272`), et en A3 les mots-clés sont rajoutés une seconde fois en suffixe `[KEYWORDS: …]` (§7.4). Résultat : un nom de personnage
compte via résumé + ligne CHARS + ligne KEYS + tags ×4 (A2) — BM25F non modélisé, pondération de champ effective = artefact du nombre de lignes. `dl` mélange résumé libre et listes structurées.

### 7.4 Encodeur sparse Qdrant (A3)

`src/features/vector-backend/sparse-vector-encoder.js:29-99` :

- `hashToken` = FNV-1a 32-bit déterministe (:29-36) ; `encodeSparseVector` = `tokenize(dedupe:false)` → TF brut par hash, collisions fusionnées par sommation (:58-79) ;
- `encodeSparseQuery` = fonction identique (:97-99) : les répétitions en requête pèsent plus (commentaire :85-91), aucun pré-poids IDF ni pondération de champ ;
- collection créée avec `text_sparse: {modifier:'idf'}` (`builtin-qdrant.js:487`) : Qdrant calcule l'IDF corpus serveur et applique sa propre saturation — k1/b utilisateur ignorés en A3 ;
- texte sparse = texte d'embedding + suffixe ` [KEYWORDS: …]` (`stored-chunk.js:40-44`, appliqué `qdrant.js:389-405`). En A3 les mots-clés comptent ~2× (ligne KEYS + suffixe), alias d'entités non indexés ;
- affirmation du code « collisions négligeables à ~50k tokens » (`sparse-vector-encoder.js:12-13`) : paradoxe des anniversaires ⇒ ~0,29 collision attendue à 50k (≈25 % de chances d'au moins une), 0,003 à 5k. Négligeable en pratique pour BM25 (une collision = bruit TF), mais l'argument statistique du commentaire est faux à 50k. **Recoupe F4 (§4.7) — confirmation indépendante.** Formule : collisions attendues ≈ n²/(2·2³²) ; à n=50 000, ≈0,29.

Portée réelle A3 : seul chemin où BM25 voit toute la collection (les deux autres sont bornés à l'univers ANN). C'est l'avantage théorique majeur d'A3, indépendant de tout réglage.

### 7.5 Fusion RRF / pondérée et caps d'overfetch

**RRF client A2 (`hybrid-search.js:295-391`) :** `raw(d) = Σ_i 1/(k + rang_i(d))`, k=60 par défaut (:60, `src/index.js:252`). Mais l'ordre final n'est pas le RRF pur : les entrées sont re-triées par un score d'affichage reconstruit (:340-388) :

- `textNorm = bm25/(bm25+3)` (saturation, constante 3,0 codée :346) ;
- double signal : `(0,55·cos + 0,45·textNorm)·(1+0,08·min(cos,textNorm))·(0,95+0,05·facteurRang)` (:365-370) — bonus ≤ +8 % ;
- vecteur seul : `0,55·cos·(0,9+0,1·f)` ; texte seul : `0,6·textNorm·(0,9+0,1·f)` ; sinon `0,25·f` (:371-380), seuils arbitraires `>0,01` (:362-363).

La liste « texte » contient tous les candidats ANN triés par BM25, y compris les scores à 0 (`performBM25Search`, :482-515) : le RRF ne peut rien rappeler au-delà de l'ANN — l'accord inter-listes y est artificiel.

**Pondéré (:405-472) :** normalisation min-max par batch de chaque liste, `α·v+β·t` (défauts 0,5/0,5, `src/index.js:250-251`). Min-max = maximalement sensible aux extrêmes ; si un seul candidat, tout devient 0 ou 1 selon le repli `range||1`.

**RRF Qdrant A3 :** le shim builtin envoie `{fusion:'rrf'}` sans k (`builtin-qdrant.js:118-120`) ⇒ défaut Qdrant k=2, alors que la voie plugin externe reçoit `rrfK` (défaut 60 côté client, `qdrant.js:938-939,1006`). k=2 rend le rang 1 dominant (1/3 vs 1/4) ;
k=60 égalise (1/61 vs 1/70 à rang 10 : ratio 0,87) et récompense le consensus. Les deux déploiemments Tauri (builtin) et plugin ne fusionnent donc pas de la même façon, et aucun n'est calibré par A/B dans le repo (constaté aussi §6 rang 15).

Astuce plugin A3 : score RRF sans magnitude, `hybridQuery` refait un lookup dense parallèle et remplace `score` par le cosinus en gardant l'ordre RRF (`qdrant.js:986-1065`). Conséquence : un hit sparse-only hors fenêtre dense reçoit cos=0 et est éliminé par
tout seuil >0 (:982-985, délibéré mais en tension avec l'objet du sparse). **Même tension que 01-11.**

**Caps / overfetch (récapitulatif chiffré) :**

| Mécanisme | Formule | Référence |
|---|---|---|
| A1 sur-échantillonnage | `min(100, max(10, 2·topK))` | bm25-scorer.js:754-756 |
| A2 candidats | `min(3·topK, 100)` | hybrid-search.js:150 |
| EventBase par (collection × texte × pièce) | `2 × eventbase_retrieval_top_k` (défaut 20) | eventbase-retrieval.js:642 |
| Qdrant prefetch / jambe | `4 × topK` ; rerank interne `max(topK, prefetch/2)` | qdrant.js:972, builtin-qdrant.js:1053,1102 |
| Corpus-stats | 10 000 chunks fetch | corpus-stats.js:58 |
| Pièces de recherche | cap 4 / texte | eventbase-retrieval.js:330-362 |

Avec topK=10 : A1 voit ≤100 candidats uniquement si le 101ᵉ dense est lexicalement pertinent — jamais. Le plafond 100 est un plafond de rappel lexical en Standard, pas un réglage de qualité.

Cosinus côté builtin Standard : scan exact O(N·Image) `dot/(‖a‖‖b‖)` (`builtin-similharity.js:473-485,531-543`) ; si l'hôte ne renvoie pas de score, score synthétique linéaire par rang `1 − (i/n)·0,5` (:574-577) qui pollue `vectorScore` en aval (A1 le suppose
[0,1] réel).

### 7.6 Rerank pondéré EventBase, récence, ancrage, variété

**Formule JS (`eventbase-retrieval.js:39-44,90-99,860-875`) :**

```
final = w_cos·cos + w_imp·(importance/10) + w_per·[should_persist] + w_rec·récence + anchorBoost
```

Poids par défaut 0,55 / 0,20 / 0,15 / 0,10 (`src/index.js:382-385`), renormalisés à somme 1 (:90-99). Cosinus lu via `eventSimilarityOf` (préfère `vectorScore`, évite les scores fusionnés/formule : `eventbase-search.js:41-44`) — bon point. ⚠️ Incohérence
interne : si Standard sans plugin, poids cosinus forcé à 0 pour les paramètres natifs (:671-687) mais recalculé sans ce forçage pour le chemin JS (:824-831, `rawWeights` relit les settings bruts). JS et natif divergent précisément dans le cas dégradé. **C'est
01-5, confirmé indépendamment par les agents 01 et 10.**

**Décroissance temporelle :** `récence = 0,5^(âge/demiVie)`, `âge = chatLength − source_window_end`, `demiVie = max(40, 0,2·chatLength)` (:74-83). Propriété : la demi-vie croît avec le chat (400 msgs dans un chat de 2000) — un événement « fondateur » garde 0,5
de récence à 400 messages de distance. Âge négatif (archives cross-chat) clampé à 0 ⇒ récence 1. Terme de classement, jamais suppression — choix sain. **Voir 01-6.**

**Importance LLM non calibrée :** entier 1-10 imposé par schéma (`eventbase-schema.js:235-246`, défaut 5 si absent/non-numérique), filtré à l'écriture (≥3 par défaut, `src/index.js:341` ; `eventbase-workflow.js:698-699`) et à la lecture (≥1,
`src/index.js:344`). Aucune calibration : le même événement peut valoir 7 ou 8 selon modèle/température, et `importance/10` linéaire suppose une échelle cardinale que le LLM ne fournit pas. Corrélation probable avec `should_persist` (même LLM, même appel) ⇒
double comptage partiel des poids 0,20+0,15.

**Anchor boost (:105-120,838-875) :** +0,20 par défaut (clampé [0 ; 0,5], `src/index.js:387-392`, justification « grille 4 runs » non archivée), plat et additif après renormalisation (peut dépasser 1 et dominer importance+récence réunies 0,30) si un keyword
(len≥2) est sous-chaîne du dernier message utilisateur en minuscules. Faux positifs : keyword court inclus dans un autre mot (« or » ⊂ « sword ») ; fréquence/longueur ignorées. Utile en CJK (pas de frontières de mots), dangereux en latin court.

**Rerank natif Qdrant (`builtin-qdrant.js:1067-1141`) :** `formula.sum = [w_cos·(rrfScoreScale·$score), w_imp·importance/10, w_per·[persist], w_rec·exp_decay(source_window_end→chatLength, scale=demiVie, midpoint=0,5)]` (:1104-1112), filtres serveur
`importance≥min` et `source_window_end < seuil` (:1091-1096). Problème d'échelle central : `$score` est le score RRF (k=2 ⇒ max ≈0,67 si double rang 1, typiquement 0,3-0,5), multiplié par `rrfScoreScale=1` jamais réglé (:1083, absent de `rerankParams`
`eventbase-retrieval.js:691-698`). Le terme « cosinus » natif vaut donc au plus ~0,18 effectif contre 0,55 en JS : les poids affichés ne signifient pas la même chose en natif et en JS, et le mode comparaison (overlap + Spearman, :524-579) mesure précisément
cet écart sans le corriger. Champ `importance` absent : pas de défaut 5 côté formule (contrairement au JS). `exp_decay` symétrique autour de la cible là où le JS clampe les âges négatifs. **C'est 01-1 et 01-10, confirmés indépendamment par les agents 01 et
10.**

**Déduplication et diversité (:56-65,425-511,879-925) :**

1. Identité : même `event_id`/`_hash` ⇒ garde le max score (:295-305) ;
2. Quasi-doublons gloutons par score décroissant : même `event_type` et Jaccard personnages (minuscules, sans trim ni fold) ≥0,6 et `|Δwindow_end| < gap` (défaut 10, 0-200) ; échappatoire si les deux scores (non-formule) ≥0,75 (:462-479). Ni résumé, ni lieux/items comparés ; alias non résolus faussent le Jaccard ;
3. Profondeur de contexte (défaut 0 = désactivé) : retire `window_end ≥ chatLength−depth` (:495-511) ;
4. Variété par type (`event-variety-core.js:35-57`) : sélection gloutonne, score ajusté `s − |s|·(1−(1−force)^repeatsType)`, force défaut 0,15 (max 0,5). Diversification par étiquette, pas MMR sémantique : deux combats très différents ne se pénalisent pas au-delà du type, deux quasi-identiques de types différents ne sont pas pénalisés. Voir idée 11 (§6.5) pour les limites NaN et type `other`.

### 7.7 Budgets, découpage d'embedding et pièces de requête

**Budget temps/tokens (`src/shared/retrieval-budget.js`) :** résolution unique clampée (:67-71) : base 15 s [3 s ; 120 s] (`constants.js:57-67`), planner Agent 30 s + requête 10 s (`constants.js:76-79`), extra = planner+requête (Agent) ou 3×planner+requête
(StoryArc), uniquement si Qdrant (`retrieval-budget.js:183-188`) ; total EventBase = base+extra (:197-199). Exécution par `TimedRun` : dépassement ⇒ tour sans mémoire, requêtes annulées (`constants.js:43-55`). Aucun budget de tokens injectés pour EventBase
(topK fixe) ; seul le Summarizer a un plafond caractères (10 000, `src/index.js:327`). LoreBase ajoute +30 s hors de ce module (commentaire :76-77). **Voir 01-7 et 01-12.**

**Chunking d'ingestion = l'événement, pas le token :** fenêtre LLM de 2 messages, overlap 0 par défaut (`src/index.js:295-296`), max 3 événements/fenêtre (`src/index.js:342`) triés par importance et tronqués à l'extraction (`eventbase-extractor.js:501-506`) :
plafond de rappel amont fixé avant tout embedding. Chaque événement = 1 vecteur dense + 1 sparse sur `buildEmbedText` entier (pas de sous-chunking, pas d'en-tête de contexte type arc/scène) ; `sub_tags`, importance, persist, event_id ne sont pas dans le texte
(`eventbase-schema.js:310-322,328-362`, `parseEmbedText` perd importance/persist en Standard natif). Deux événements « bagarre de taverne » à 800 messages d'écart ont des textes quasi identiques — seul `source_window_end` les distingue, et il n'est pas dans le
vecteur.

**Pièces de requête (`search-pieces-core.js:22-68`) :** taille par provider : transformers 4000, ollama 2000, llamacpp/kobold 500, autres 6000 (`providers.js:38,49,59,72,81,90,104`). Estimateur `searchTokens = max(1·car. CJK + 1,3·mot latin + 1·lettre autre,
nonEspaces/4)`. Découpe lignes→phrases→espaces→runs, jamais d'overlap. Puis cap 4 pièces/texte avec échantillonnage régulier début/fin (`eventbase-retrieval.js:330-362`) : le milieu d'un long message est systématiquement abandonné en dense comme en sparse
(chaque pièce cherchée séparément ; l'ancre ne voit que le dernier message). Le cap s'applique par texte puis union (jusqu'à 8 pièces effectives, :723).

### 7.8 Compaction / dédup à l'écriture

`eventbase-compaction-core.js:33-62` + `eventbase-window-replacement-core.js:86-102` : à la relecture d'une fenêtre, les événements de même span (même premier/dernier message), partageant ≥1 hash de message et écrits avant la plus récente extraction
(`created_at` numérique requis) sont remplacés ; les `story_links` pointant sur eux sont réécrits vers le premier événement conservé de la fenêtre (ou supprimés si aucun). Limites :

- ne traite que les relectures de fenêtre : aucune dédup sémantique entre fenêtres distinctes (même fait raconté deux soirs de suite reste en double, seul le dédup Jaccard §7.6 le masque à la lecture) ;
- fenêtre sans `created_at` (anciens événements) : laissée intacte (:13-16) ;
- transfert de lien aveugle au premier événement : la causalité du lien peut pointer vers le mauvais fait de la fenêtre ;
- aucune supersession de faits contradictoires, aucun `valid_to` — la compaction supprime des versions d'extraction, elle ne résout pas des états du monde.

### 7.9 Résolution d'entités (characters / locations / items / concepts)

- À l'ingestion, quasi rien : `normalizeStringList` = trim + dédup exacte (`src/shared/string-list.js:11-16`). `Aster`/`aster`/`Astèr` = trois personnages ; aucun pliage casse/accents/alias pour characters, locations, items, concepts, keywords (`eventbase-schema.js:254-258`). Exceptions : concepts→keywords dédup insensible à la casse (:264-272) ; `sub_tags` nom retrouvé insensiblement à la casse dans son tag puis réécrit sous la graphie du tag (:194-205, marques `title`/`faction` :61-64).
- Couche StoryArc (personnes uniquement) : `ENTITY_KINDS` ne contient que `people→characters`, excluant les marques `title` (`story-arc-entity-core.js:26-28`). Locations/items/concepts : aucune résolution d'entité dans le code actuel.
- Fusion manuelle {nom gardé: [autres noms]}, clés en `toLowerCase()` seul (:56,136-144) ; correspondance « mot entier » : latin par lookbehind/ahead `(?<![\p{Script=Latin}\p{M}])…(?![…])` (:52-55, accents préservés, `Zoë`≠`Zoe`, formes précomposée/décomposée distinctes), scripts sans espaces par frontières Intl.Segmenter (:62-77,108-112), coréen par liste de particules (:87-96,113-117). `buildEntityNameWriter` réécrit au plus long (:207-218) à la lecture uniquement — les vecteurs stockés gardent l'ancien nom ; `entitySearchText` compense côté requête StoryArc en ajoutant les alias dont la part d'événements ≥10 % (:254-266), absent du chemin EventBase principal et de l'index sparse.
- Entity-Lore : même `isSameName` trim+minuscules (`entity-lore-core.js:108`), plus `bareTitle` qui retire les préfixes `[tag]` et les notes entre parenthèses (:118). Aucun `normalize('NFD')` / pliage diacritique nulle part dans `keyword-search`, `eventbase`, `vector-backend` (vérifié par grep) : un nom accentué en requête sans accent ne matche ni BM25, ni l'entité, ni le dédup Jaccard.

### 7.10 Limites synthétiques par algorithme

| Algorithme | Limite principale |
|---|---|
| Tokenisation requête A1/A2 | Espace tokens requête ≠ index (segmenter, apostrophes, chiffres, CJK 1 car.) ⇒ BM25 dégradé silencieusement, surtout FR/CJK jieba/tiny |
| Porter maison | Règles anglaises appliquées aux autres langues latines ; mesure approximée |
| BM25 client | tf≈1 (dédup) ⇒ k1 inopérant ; δ en plancher IDF écrase les termes fréquents ; max-normalisation instable ; champs mélangés sans BM25F ; rappel borné ANN |
| IDF corpus | Rebuild complet O(N·tokens) par session/invalidation ; null sans plugin ⇒ IDF local trompeur ; N inclut les vides ; tronqué à 10 000 en silence |
| Sparse FNV | Collisions fusionnées (bruit TF) ; TF brut sans saturation côté client (déléguée à Qdrant) ; double comptage des keywords |
| RRF client | Re-tri par score synthétique ≠ RRF pur ; listes non indépendantes (même univers ANN) ; constantes 0,55/0,45/3,0/0,08 non calibrées |
| RRF Qdrant k=2 vs 60 | Deux sémantiques selon déploiement (builtin/plugin) ; `$score` RRF injecté dans la formule avec un poids « cosinus » ⇒ échelle fausse en natif |
| Rerank pondéré | Importance LLM cardinale supposée ; persist/importance corrélés ; cosinus de textes courts bruité (événements ~30-80 tokens) ; poids jamais ablatés |
| Récence | Demi-vie proportionnelle au chat ⇒ « récent » relatif, non absolu ; archives cross-chat faussent l'âge |
| Anchor boost | Sous-chaîne plate, seuils arbitraires, peut dominer le score normalisé |
| Déduplication | Jaccard personnages seuls (pas de texte), alias non résolus, échappatoire 0,75 magique |
| Variété | Diversité par type, pas sémantique (pas de MMR) |
| Compaction | Uniquement relectures de fenêtre ; pas de supersession ni de dédup sémantique inter-fenêtres |
| Entités | Personnes seulement (StoryArc), casse seule, pas d'accents, pas d'indexation d'alias, locations/items/concepts non résolus |
| Chunking | Événement entier en 1 vecteur sans contexte ; cap 3 év./fenêtre à l'ingest ; milieu des longues requêtes abandonné (cap 4 pièces) |
| Budgets | Temps seulement ; aucun budget de tokens injectés ni d'adaptation au coût par candidat |

### 7.11 Ce que prouvent vraiment les tests existants (algorithmique)

| Test | Prouve | Ne prouve pas |
|---|---|---|
| tests/bm25-scorer.test.js (555 l.) | Stemmer EN, split/minLength/stopwords/dédup, ordre trivial, fieldBoosting 2 docs, IDF rare>commun 3 docs, 1 phrase CJK >2 tokens (:548-555) | Optimalité k1/b/δ (aucune référence chiffrée), magnitude du coverage bonus (seulement `≥` :304-317), corpusStats (absent), alignement requête/index, jieba/tiny WASM réels |
| tests/bm25-overfetch-amount.test.js | Arithmétique `min(100,max(10,2k))` | Que 2× suffit au rappel (aucune mesure) |
| tests/sparse-vector-encoder.test.js | Déterminisme FNV, unicité des indices, TF accumulé, collisions <0,5 % sur 5k tokens synthétiques (:121-140) | Collisions sur vocabulaire réel RP/CJK, impact qualité, équivalence ingest/requête par mode |
| tests/hybrid-search.test.js (1052 l.) | Propriétés structurelles RRF/pondéré (fusion, présence, cap 1, k modifie le brut) | Aucune pertinence : listes fabriquées 1-3 éléments ; dual signal seulement `>` sur scores fabriqués (:286-306) ; k=60 constante assertée (:75-79) |
| tests/corpus-stats*.test.js | Équivalence tranches vs passe unique, cache/single-flight/invalidation | Qualité IDF (nombres = implémentation, pas référence annotée) |
| tests/retrieval-budget.test.js | Clamps, défauts, additions Agent/StoryArc, garde planner<budget | Que 15 s/30 s sont de bons budgets réels |
| tests/eventbase-retrieval.test.js (729 l.) | Orchestration : embedding unique partagé, fin sur échec propre, fusion identité, filtre importance, seuil similarité, cap pièces, variété (:713-729) | Qualité de classement (scores fabriqués 0,9−0,01i :125-139) ; aucun test unitaire direct isDuplicateEvent/récence ; rerank natif en forme de requête (tests/builtin-qdrant.test.js:760), pas en équivalence |
| tests/eventbase-compaction-core.test.js | Remplacement fenêtre et transfert de liens sur cas fabriqués | Doublons inter-fenêtres, liens mal transférés, `created_at` absent réel |
| tests/story-arc-entity-core.test.js | Frontières latin accentué/CJK/coréen, plus long nom gagne, partage ≥10 % entitySearchText | Résolution automatique (merge manuel), alias accents/casse mixte, locations/items |
| tests/search-pieces*.test.js, language-modes.test.js, standard-retrieval.test.js | Estimateur de tokens, découpe sans perte, locales stop-words, routage | Fidélité de l'estimateur aux vrais tokenizers ; segmentation jieba/tiny bout en bout |

Constat transverse : **aucun jeu de requêtes étiquetées ni métrique rappel/précision** (`tests/fixtures/` ne contient que `captured-reply.txt` et `lorebase-trial-prompts.json`, non utilisés pour le ranking). Tous les tests sont structurels/déterministes. Seul
instrument de mesure : le mode comparaison JS-vs-natif (overlap@20 + Spearman ρ, `eventbase-retrieval.js:524-579`) — mesure un écart entre deux implémentations, pas une pertinence.

### 7.12 Alternatives classées par gain/effort (1 à 12)

Prérequis commun : **banc étiqueté** — 30-50 requêtes réelles par chat avec événements pertinents jugés 0/1/2, métriques Recall@10, nDCG@10, MRR ; réutiliser `makeEvent` (`tests/eventbase-retrieval.test.js:125`), corpus synthétiques bm25-scorer/corpus-stats,
brancher les variantes derrière les settings existants. Complexité d'évaluation O(requêtes × variantes × candidats) triviale (<1 s JS pour 50×6×100).

| # | Alternative | Effort | Complexité | Gain attendu | Test de vérification |
|---|---|---|---|---|---|
| 1 | Unifier la tokenisation requête sur `tokenize()` pour A1/A2 (sélection fréquentielle après tokenisation canonique, respect du mode jieba/tiny, apostrophes/chiffres alignés) | S (1-2 j) | O(\|Q\|) identique | Élevé : supprime le mismatch silencieux CJK-Jieba/tiny et FR | Banc + égalité des tokens requête/index par mode/langue |
| 2 | Corriger l'échelle du rerank natif : soit `rrfScoreScale≈3` (normaliser le $score RRF k=2 vers [0,1] : max théorique 2/3), soit lookup cosinus parallèle comme le plugin (`qdrant.js:986-1053`), formule sur cosinus | S-M | +1 requête dense ou constante | Élevé : poids natif=JS comparables, seuils stables | Mode comparaison : Spearman natif/JS >0,95 sur corpus fixe |
| 3 | A/B RRF k ∈ {2,10,60} × voies A1/A2/A3 à prefetch fixe, publier Recall/nDCG | S (après banc) | O(1) variante | Élevé : tranche la divergence k=2/k=60 et le bonus double signal | Banc étiqueté ; `hybrid_rrf_k` + shim |
| 4 | IDF standard `ln(1+(N−df+0,5)/(df+0,5))` au lieu de `max(0,ln)+0,5` ; corpus-IDF incrémental (df à l'insert O(termes uniques/doc)) au lieu du rebuild | XS / M | O(1) / O(u) par doc | Moyen : discrimination des termes fréquents restaurée ; supprime ~674 ms/session | Test IDF monotone + banc ; temps de build corpus-stats |
| 5 | BM25F léger : TF/longueurs par champ (résumé, entités, keywords), poids de champ réglables, suppression du double comptage suffixe+tags A2/A3 | M | O(tokens) identique, mémoire × champs | Moyen-élevé sur requêtes nom/propriété | Banc stratifié par type de requête |
| 6 | Ablation des poids du rerank (cos/importance/persist/récence/anchor/variété) leave-one-out sur banc ; importance en quantile du batch plutôt que /10 brut | S (après banc) | O(variantes) | Moyen-élevé : détecte les poids morts/doublons (persist≅importance) | Banc + grille 4 poids ± anchor |
| 7 | MMR sémantique en complément de la variété par type : glouton `λ·score − (1−λ)·maxSimAuxSélectionnés`, similarité TF-IDF des événements (vecteurs denses indisponibles en Standard client) | M | O(K·C·\|tokens creux\|), K=10, C≈100 négligeable | Moyen : diversité réelle quand le dédup Jaccard laisse passer des quasi-doublons de casts différents | Banc avec paires quasi-doublonnes plantées ; nDCG + taux de doublons top10 |
| 8 | Indexation lexicale des alias : alias canoniques ajoutés au sparse seul à l'insert (pas de re-embed dense), rafraîchi au merge StoryArc | M | O(N·alias) à l'écriture, re-upsert sparse ciblé | Moyen : requêtes surnom/titre A3+A2 sans attendre StoryArc | Banc de requêtes-alias ; base `story-arc-entity-core` |
| 9 | Pliage diacritique en double token (`zoë→zoe` ajouté, originale conservée) dans `tokenize()` ingest+requête | S | +~10-30 % de nnz sparse | Moyen FR/ES/DE ; nul EN/CJK | Golden tokens FR accentués ; banc de noms accentués |
| 10 | Cap pièces adaptatif : budget de pièces selon le temps restant du TimedRun, requête sparse sur texte entier en A3 (pas par pièce) | M | O(pièces) requêtes | Moyen sur longs messages RP (milieu aveugle actuel) | Banc de longs messages avec fait saillant en milieu |
| 11 | Dédup sémantique à l'écriture bornée par fenêtre/entité (cos≥0,92 + même entité + proximité temporelle ⇒ lien `supersedes` plutôt que suppression) | M-L | O(bucket²·d) borné, pas O(N²) global | Moyen : réduit l'inflation d'index ; risque de fausse fusion à mesurer | Corpus de doublons inter-fenêtres plantés ; précision/rappel de fusion |
| 12 | Encodeur sparse appris (bge-m3 dense+sparse) ou BM25F serveur Qdrant | XL | migration de modèle + ré-embedding complet | Incertain à cette échelle (<10k events) ; supprime FNV/tokenizer maison | Latence mesurée en WebView cible d'abord (aucun chiffre fiable dans le repo) |

Explicitement non recommandés en tête : cross-encoder par défaut (0,5-5 s/100 candidats CPU, gain non répliqué), décroissance comme suppression, GraphRAG/PPR côté client — aucun sans banc étiqueté préalable. **Priorités de la note 10 :** P0 (bugs de
sémantique, pas tuning) : divergence tokenisation requête A1/A2 (§7.2) ; échelle `$score` rerank natif (§7.6) ; divergence poids cosinus JS/natif en Standard sans plugin (§7.6) ; RRF k=2 builtin vs k=60 plugin (§7.5). P1 (mesure avant réglage) : banc étiqueté
30-50 requêtes + A/B k/poids/anchor sur A1/A2/A3 — l'absence de ce banc rend tous les réglages actuels (0,55/0,20/0,15/0,10 ; bonus 8 % ; demi-vie 20 %) non falsifiables. P2 (qualité) : BM25F/champs, IDF standard + incrémental, alias au sparse, pliage
diacritique, MMR, cap pièces adaptatif.

> **Encadré — Verdict de la section 7.** Système structurellement sain (trois voies explicites, rerank traçable avec mode comparaison, budgets temps qui dégradent proprement, tokenizer verrouillé en A3) mais algorithmiquement non calibré : chaque constante
> mesurable (k1, b, δ, k RRF, poids rerank, anchor, demi-vie, seuils 0,6/0,75/0,01) est soit héritée, soit codée en dur, soit justifiée par une grille non archivée — et aucun test ne mesure une pertinence.

## 8. Coûts LLM et réduction déterministe

### 8.0 Plomberie commune et principe directeur

**Un seul émetteur chat.** `postChatCompletion()` (`src/features/llm-provider/llm-provider-call.js:265`, fetch manuel `:370`, branche profil ST `:498-500`) est le seul transport chat-completions. Jev passe par une route « decisions » séparée. Les embeddings
passent par le plugin Similharity ou le shim WebView builtin.

**Le rapport de fin d'appel existe déjà.** Chaque appel remonte (feature, modèle, durée, outcome, `usage{prompt,completion,total,cached}_tokens`) : `llm-provider-call.js:318-327,552-559` ; features énumérées `llm-call-report.js:14-19` (`eventbase`, `lorebase`,
`storyarc`, `agent`). Mais il n'est consommé qu'en externe via l'événement PublicAPI (`public-api.js:349`) : aucun compteur interne, aucun plafond par feature. **C'est B12 et le prérequis R4 (§8.4).**

**Constat transverse :** `postChatCompletion` ne retente **jamais** lui-même ; chaque consommateur a sa politique (ou aucune). Aucun cache de réponse LLM n'existe côté client (seul le prompt-cache *fournisseur* est exploité — §8.1.4). Le prix OpenRouter est
lisible programmativement (`openrouter-model-price.js:21`), utilisé pour les estimations affichées (liens, read-again) mais jamais pour router/aiguiller.

**Principe des propositions (§8.4) : déterministe d'abord.** Seuils sur quantités mesurables (tokens estimés par `searchTokens`/`estimatedTokens`, scores de recherche déjà produits, types d'événements déjà étiquetés, hash exacts). Aucune proposition ne repose
sur « un meilleur prompt ». Chaque gate peut d'abord fonctionner en mode shadow (décision journalisée, appel quand même effectué), et chaque skip retombe sur le chemin déterministe déjà en place (pre-search, coupe par règle, sans-liens, note précédente),
jamais sur un échec.

**Aucune télémétrie runtime n'existe dans le repo :** toutes les économies ci-dessous sont des **modèles chiffrés** (formules du code × hypothèses explicites), pas des mesures utilisateur. Le seul chiffre mesuré dans le code est la passe de liens StoryArc (1
810 tok entrée / 320 tok sortie par événement, `story-arc-links-core.js:74-78`), plus la fixture de pick LoreBase (prompt 15 070 tok dont 10 141 cachés, 67 % — fixture, pas télémétrie).

### 8.1 Inventaire des appels (cartographie des notes 02 et 09, concordante)

#### 8.1.1 Extraction EventBase — le poste n°1

- **Qui/quand :** `extractEvents()` (`eventbase-extractor.js:388`, appel `:189-201`), pilotée par `runEventBaseIngestion` (`eventbase-workflow.js:241`) : auto-sync avant chaque réponse (fenêtres complètes seulement, `:370-373,377-378`) et vectorisation manuelle/backfill.
- **Fréquence :** `fenêtres = messages / pas`, `pas = taille − overlap` (`eventbase-workflow.js:284-290`, grille `eventbase-window-grid-core.js:26-29`). Défauts : taille **2 messages**, overlap 0 (manuel, `index.js:295-296`) ; auto-sync **1 tour = 2 messages** (`index.js:301`). Concurrence 3 fenêtres par lot (défaut `:241`), pipeline extract↔insert (~35 % de temps gagné, `:299-307`).
- **Modèle :** `chat_model` (défaut `''`, `index.js:231`) sur le provider choisi Core (profil par défaut). Pas de modèle par défaut : l'utilisateur configure. Partagé avec StoryState (même connexion).
- **Tokens :** entrée = prompt fixe ≈ **3 500 tok** mesuré (`buildExtractionPrompt('')` = 13 968 car. ; `prompts-i18n.js` : règles 11 462 car. + langue 1 067 + exemple 1 017 + pied ≈ 13 800 car.) + extrait (2 messages nettoyés) + bloc reasoning plafonné à **600 caractères/message** (`eventbase-extractor.js:51,413`). L'estimateur `extractionInputTokensOf` (`eventbase-read-again-core.js:50-53`) calcule exactement `fenêtres × promptTokens + texte × taille/pas`. Sortie : plafond `eventbase_max_tokens` défaut **2 048** (`index.js:293`, fallback code 4 096 `extractor:57`), `max_events_per_window` défaut **3** (`index.js:342`), température 0,2, timeout 60 s (`index.js:294`).
- **Retries :** passes de renvoi internes : les fenêtres échouées sont renvoyées jusqu'à **2 passes supplémentaires** (backoff 5 s/10 s, `eventbase-workflow.js:52,1040-1064`), sauf si la fenêtre était déjà sur le registre « unfinished » au départ (1 envoi/run, `:819-824`). Les erreurs fatales (auth/modèle/connexion) stoppent le run (`extractor:88-102`).
- **Caches/gates existants :** empreintes de fenêtres persistantes (hashes normalisés, `eventbase-message-hash.js:38-56`) — une fenêtre déjà extraite n'est jamais repayée ; quick-exit auto-sync (`workflow:370-373`) ; *settle lag* (le dernier tour swipeable n'est pas extrait, `index.js:302-310`) ; fenêtre vide → skip sans appel (`extractor:422-425`, seul gate pré-LLM actuel, trivial) ; events < importance 3 jetés **après** paiement LLM (`index.js:341`, filtre `workflow:698-704`).
- **Usage perdu :** `_requestExtraction` retourne le texte seul (`extractor:206`) ; `usage` n'alimente que le rapport externe. Le taux de prompt-cache fournisseur sur l'extraction n'est donc jamais journalisé (contrairement au pick LoreBase). **Recoupe B1/B12 — le coût template ~3 500 tok est vu indépendamment par les agents 02 et 09.**

#### 8.1.2 StoryState, AgentMode, StoryArc, LoreBase, Entity-Lore

**B. StoryState (VectTauri) — compaction LLM incrémentale.**

- `onExtractionRun` (`story-state.js:627-647`) : 1 appel toutes les `story_state_update_every` fenêtres (défaut **3**, `index.js:462`) ; rebuild manuel complet par chunks (`takeBackfillChunk`, `story-state.js:464-476`) ; rebuild auto seulement si la note est vide après ingestion manuelle (`:663-679`).
- Fréquence : ≈ 1 appel / 3 fenêtres = ~1 appel / 3 tours en auto-sync.
- Modèle : même connexion que l'extraction (feature déclarée `eventBase` dans le rapport, `story-state.js:295` — **les tokens StoryState sont comptés dans le seau eventbase**, voir B9).
- Tokens : prompt fixe ≈ 400 tok (`story-state-prompts.js:31-63`) + note précédente (≤2 000 car. défaut) + messages frais plafonnés : 30 messages, 1 200 car./message, **14 000 car. total** (`story-state.js:58-60,333-344`). Sortie plafond 1 000 tok (défaut, `index.js:464`), timeout 60 s.
- Retries : aucun. Garde-fous : réponse suspecte (<30 % de la note si >300 car.) rejetée (`:147-151,417-420`), verrou/édition concurrente respectés (`:422-429`), 1 update/chat en vol (`:346,369`).
- Rebuild : séquentiel, sans signal/queue/retry ; nombre d'appels estimé avant (`:483-494`) ; **all-or-nothing : échec au chunk k = tous les appels précédents perdus (`:549-564`)**.

**C. Planner AgentMode — 1 appel/tour, en parallèle du pre-search.**

- `_searchPlannedQueries` (`agentic-retrieval.js:277-492`), lancé en `Promise.all` avec le pre-search (`:198`) si mode actif + backend Qdrant. **Aucun gate** : ni longueur du message, ni suffisance du pre-search ne sont testés avant l'appel (seul le cas « pas de connexion » court-circuite, `:281-286`). Vérification des collections **après** l'appel (`:400-405`, voir B6c).
- Modèle : `agent_model`, hérité du modèle EventBase si vide (`inherited-connection.js`, `:741-753` ; défauts `index.js:427-429`).
- Tokens : système fixe ≈ **1 700 tok** (header 4 578 car. + exemples 2 172 car., `prompts-i18n.js:181-254,462-513`) + tours récents : profondeur défaut 3 (1-50, `index.js:436`), chaque tour tronqué à **3 500 car.** (`agentic-retrieval.js:932,938-952`). Sortie : plafond défaut **2 000 tok** (`constants.js:92`, réglable 256-32 000), requêtes validées/dédupliquées exactes puis plafonnées à 6 (`:971-986`, défaut `index.js:437`). Timeout planner 30 s (`constants.js:76`).
- Fanout : chaque requête validée = 1 embedding + 1 recherche/collection (`:428-467`), topK = 2× topK EventBase (`:407`). Deadline 10 s (`constants.js:77`).
- Retries : aucun (échec → pre-search seul, `:358-366`). `response_format json_object` non forwardé par le proxy ST (`:890-895`).

**D. StoryArc — routeur (1/tour), thread-pick et block-cut (conditionnels).**

- Routeur : `_routeStoryQuestion` (`agentic-retrieval.js:580-609`), lancé en parallèle du pre-search (`:125-127`). Seul gate actuel : question vide → forme `scene` sans appel (`:586`). Système court (~250 tok, `story-arc-core.js:172-181`) + 2 derniers tours (tronqués 3 500 car.). Plafond sortie **9 000 tok** par défaut (`constants.js:101`, partagé par tous les appels StoryArc), timeout = celui du planner (30 s, `:525`). Modèle : *link model*, défaut **`openai/gpt-6-luna`** (`index.js:423`), reasoning effort = celui du Core (`:629-634`). Appelé même sur les tours ordinaires prévisibles (garde = message vide seul).
- Thread-pick : uniquement si forme ∈ {chain, why, bigger_plot} **et** liens utilisables (`story-arc-retrieval.js:347`) ; effort `low` (`:620-622`). Entrée : liste des threads (préfixe stable conçu pour le prompt-cache, `story-arc-core.js:253-267`), **sans cap** — elle croît avec l'histoire.
- Block-cut : uniquement si bloc > lignes gardées (`isBlockCutNeeded`, `story-arc-retrieval.js:271` ; `story-arc-core.js:513-515`) ; système ~767 car. + 40-100 seats. Tournée ordinaire (`scene`) = coupe par **règle fixe, zéro LLM** (`agentic-retrieval.js:136-145` — bon modèle du genre, déjà en place).
- Retries : aucun ; tout échec retombe sur pre-search/règle fixe (`:524-566`).
- Lectures de recette spéculatives : démarrées en parallèle du routeur, AVANT sa réponse (`agentic-retrieval.js:123-127`) ; pool = query `keywordQuery||searchText`, pièces ≤4, pool 200 (`story-arc-retrieval.js:130`) ; listing `limit 50000` (`:41`) + embeddings/search par pièce, timeout 10 s (`:109-135`) ; listing caché en session (`:174-216`). Routeur en échec/inconnu : lectures payées jetées (hors listing caché). Merges d'entités : pool retardé + embeddings différents (`:331-338`, voir 01-12).

**E. Liens StoryArc — passe par lots de 5 événements (le pire cas de retries).**

- `_linkEvents` (`story-arc-links.js:175-286`) — passe manuelle « Regenerate links » (événements non décidés seulement sauf relink, `:406`) ; auto-liens des nouveaux événements après ingestion si la collection a déjà eu une passe et ≤50 nouveaux (`:70,464-512`) ; re-liens après « read again » (`:534-576`).
- Modèle : link model (défaut Luna), effort = défaut du modèle (`resolveStoryLinkLlmConfig`, `agentic-retrieval.js:763-777`).
- Tokens — **seul chiffre mesuré du code** : **1 810 tok entrée / 320 tok sortie par événement**, 6,24 s/événement à 8 parallèles, mesuré sur une passe de 1 437 événements (`story-arc-links-core.js:74-78`) ; estimateur `estimateStoryLinkPass` (`:101-111`). Donc ~9 k in / 1,6 k out par batch de 5. Candidats LLM : 10 plus proches par vecteur stocké + 3 récents (`:53-55,253-256`) — **aucun embedding payé** pour la passe manuelle (vecteurs stockés relus) ; le chemin « nouveaux événements » paie 1 recherche (donc 1 embedding, pool 40) par événement (`links.js:491-500`).
- Retries — **le pire cas du repo** : lot essayé **2 fois** (`:66,140-152`), puis fallback **par événement ×2 essais chacun** (`:247-258`), plus re-décision individuelle des entrées manquantes (`:268-272`) : jusqu'à ~2 + 5×2 = **12 appels pour 5 événements**. Arrêt après 10 échecs consécutifs (`:68`) ou modèle invalide. Timeout 180 s (`:65`) ; cap 9 000 ; parallélisme batches 3/8 (`:72-73,282`) ; queue : signal d'attente seulement, non passé à l'appel en vol (`:84-92,102-112`).
- Cache : décision stockée sur le point (`story_links`) ; une passe ne repaie que les non-décidés. Aucun mémo par hash événement+candidats. Sans candidat = 0 appel, stocké `[]` décidé (`:83,221-228`) ; échec = undecided.

**F. LoreBase pick par réponse — 1 appel/tour (deux moteurs).**

Déclenchement commun : `prepareLoreForReply` (`lorebase-reply.js:407-422`) à chaque génération de type réponse (normal/swipe/regenerate/continue/quiet-to-loud), jamais en dry-run ni sur slash-commands seules. Scène = **6 derniers messages sans plafond
caractères** (`lorebase-scene-core.js:8,41-43`).

- **High Accuracy (Luna)** : `loreForReply` (`lorebase-reply-core.js:295-323`). Entrée = système + **table des matières complète** (titre+clés+description de *chaque* entrée sélectionnée, `lorebase-pick-core.js:58-98`, placée en fin de système pour le prompt-cache fournisseur) + scène + instructions. Sortie plafond 9 500 tok (1 500 + 8 000 d'allocation thinking, `:20-21`), effort `low` (mesuré nécessaire, `:22-23`), timeout 30 s (`:49`). Repère présent dans les tests : prompt 15 070 tok dont 10 141 cachés (67 %) — fixture, pas télémétrie. Le partage caché est journalisé (`pickCacheShare:271-277`, log `lorebase-reply.js:237-240`). **Aucun pré-filtrage** : 200 entrées = 200 lignes lues à chaque tour.
- **Fast & Cheap [Jev] (décisions)** : `loreForReplyByJev` (`lorebase-jev-core.js:124-152`). 1 appel décisions par tour via Similharity ou le shim WebView (`lorebase-jev.js:64-100`, route `:78-83` ; timeout 30 s ; builtin Tauri timeout propre 30 s `builtin-decisions.js:169-175`). Entrée = état (scène, 6 msgs non capés) + **1 question par entrée** (titre+clés, `jev-core:52-57`). Au-delà de **100 entrées**, pré-pool par recherche vectorielle (2 textes : dernier message + précédent, 1 batch embedding, `lorebase-vectors.js:284-303`) plafonné à `POOL_SEATS=100` ; **à ≤100 entrées, Jev est interrogé sur toutes, à chaque tour**. Seuil de pick 0,25 (`jev-core:16`). Modèle = profil Jev (`jev-latest` ou `gemini-decision-1`, `lorebase-jev.js:45-47`), coût rapporté en `inputTokens`/`usd` (`:95-99`). Pas de retry ; échec = aucune lore ce tour. Pool vide → Jev non appelé (`:142`, bon garde).

**G. Écriture des clés LoreBase — 1 appel/entrée (×3 au pire).**

- `askForKeys` (`lorebase-keys.js:175-192`) via `askOnLoreBase` (`lorebase-connection.js:109-117`) : entrée = texte complet de l'entrée **sans cap** + système court ; sortie plafond **11 000 tok** (3 000 + 8 000 thinking, `lorebase-keys-core.js:19`), effort = défaut modèle (`:23`), timeout 30 s. Nombre de clés demandé ≈ tokens/150, min 6 (`:83-85`).
- **Jusqu'à 3 asks du même prompt** si réponse illisible/erreur (sauf model_config/arrêt de file) (`:178-192`) — sans feedback d'erreur au modèle.
- Déclenchement : à la demande (Generate keys, sélection, régénération) — jamais automatiquement par tour. Dédup existante : les entrées ayant déjà des clés stockées sont sautées (`lorebase-keys.js:265` — session+Qdrant), concurrence 6 par défaut (1-8). Modèle : modèle LoreBase (défaut Luna sur OpenRouter/vLLM, `index.js:268`). Échec → failed en session, retenté au Generate suivant.

**H. Entity-Lore — name-check batché + 1 appel/entité (+ notes par tranche).**

- Qui/quand : run manuel ou déclenché par seuils d'événements (écriture à 10 événements nommés par défaut, catch-up tous les 30, `entity-lore-core.js:38-40`). Appels sur la connexion LoreBase en texte libre (`askTextOnLoreBase`, `lorebase-connection.js:130-133`).
- Name-check : 1 appel pour tous les noms dus (titres de toutes les entrées + 1 ligne d'événement/candidat, `entity-lore-prompts.js:86-114`, **sans cap**), plafond 10 000 tok, effort `low` (`entity-lore.js:109`), timeout 180 s (`:106`), concurrence 3 (`:807-808`). **2ᵉ appel** conditionnel seulement si des noms « named » existent et que d'autres livres ont des clés auteur (`:839-845`) — titres quasi répétés. Illisibles → noms restent dus, re-demandés au run suivant (`:883-889`).
- Entrée d'entité : 1 appel/entrée due dont `eventsToRead` non vide (gate `entity-lore.js:957-960` ; pas d'events → 0 appel en catch-up). New/rewrite = **tous** les événements perso, catch-up = delta (`:1004-1007`). Si les lignes dépassent une tranche de **30 000 tokens estimés** (`entity-lore-core.js:48,821-837`), 1 appel de notes **par tranche** (séquentiel, `entity-lore.js:1037-1042`) + 1 appel final. Plafond 14 000 tok/appel, effort défaut modèle, timeout **180 s** (`entity-lore.js:106-110`). Pas de retry ; notes non cachées entre rewrites. Échec non-config = log + compté, reste dû → retenté au run auto suivant (`:984-993`). Stop : appel en vol non annulé.
- Cascade après écriture (site 18) : save entrée → embeddings des parties changées (`saveEntryWithVectors`) ; puis `writeMissing(BOTH)` + `regenerateKeys` des updated (`entity-lore.js:1118-1169`). Gardes : autre chat ouvert / run arrêté / LoreBase en écriture → différé au run suivant (`:1153-1160`). **Double-pay clés possible** : updated sans clés → `writeMissing` écrit les clés du nouveau contenu, `regenerate` les réécrit dans le même run (`:1161-1165`).

#### 8.1.3 Embeddings : requêtes cachées, inserts en tempête

Deux familles de chemins, derrière `vector-api.js` :

**Requêtes (lecture)** — `getQueryVector` (`vector-api.js:695-705`) et `getQueryVectors` (`:739-746`) :

- **Cache exact** SHA-256 du texte trimé + provider/modèle/endpoint/dimension, LRU **256 entrées**, single-flight concurrent (`embedding-cache.js:29,61-78,176-322`). Rate-limit débit par connexion (`vector-api.js:103-118`, défaut 60/min) — mais voir B11 : ce rate-limit ne couvre pas les inserts de la même façon.
- **Retry : 1** après 1 s (`:707-728`), sauf erreur de config/annulation.
- Volumes par tour : EventBase embarque `keywordQuery` + `searchText` découpés en pièces (plafond `eventbase_max_search_pieces` défaut 4, `index.js:346` ; pièce = `searchPieceTokens` du provider : 500 pour llama.cpp/KoboldCPP, 2 000 Ollama, 4 000 Transformers, 6 000 OpenRouter/Custom/vLLM — `providers.js:33-118`), **chaque pièce embeddée une fois** puis réutilisée par toutes les collections (`eventbase-retrieval.js:719-745`). Archives : mêmes pièces, touchant le même cache si texte identique (`:386-398`). StoryArc recette : pièces de la question/subjet (`story-arc-retrieval.js:126`). AgentMode : 1/query (≤6/tour). LoreBase-Jev >100 : 1 batch de 2 textes/tour. Summarizer/CoreFacts/ghosting ne paient aucun embedding (listes directes).

**Insertions (écriture)** — `insertVectorItems` (`vector-api.js:452-579`) :

- Batch **50 textes/requête** (remote, défaut `index.js:155`) ou **1** (sources locales GPU, `:466-476`). Aucun cache client côté insert (le shim builtin passe même `skipCache:true`, `builtin-qdrant.js:645` ; le chemin plugin embedde côté serveur). Déduplication seulement par point Qdrant (hash d'`event_id`, `eventbase-store.js:457`) : un même texte ré-extrait est ré-embeddé.
- **Retries empilés (B4/M11)** : `retry()` **4 tentatives** (délais 5 s/8 s/8 s, `constants.js:120-134`) autour de chaque batch, avec **hedge concurrent** jusqu'à 3 requêtes dupliquées lancées à 15 s d'intervalle (`vector-api.js:198-353,487-497` ; défaut `index.js:376`) — les perdants peuvent être facturés côté serveur (commentaire `:160-162`). Par-dessus, le coordinateur EventBase réessaie l'insert **3 fois** (`workflow:763-807`) en sautant les erreurs hedge-fatales/config. Pire cas théorique rapide : 4 × 3 = 12 requêtes/batch ; pire cas « stall » côté note 02 : ~48 POST (avec le niveau transport Qdrant ×3 de M11). **Contradiction tranchée §8.2.3 : les deux bornes sont vraies selon le niveau compté.**
- Volumes : 1 texte embeddé par événement stocké (`buildEmbedText`, `eventbase-schema.js:310-322`, ~150-400 tok) ; par passage LoreBase (`lorebase-splitter`, seuls points manquants/hors modèle courant envoyés, `lorebase-vectors.js:380-411`) ; imports et forks portant leurs vecteurs = 0 embedding (`builtin-similharity.js:361-369`). LoreBase vectors : batches d'entrées entières ≤50 points (`:398-411`), sans signal d'annulation (`:411`, `run.isCurrent()` entre batches `:400-404`), déjà stockés au bon modèle sautés (`pointsMemo :154-161`), setup embedding faux → batches restants non envoyés (`:405-427`, bon garde).
- Modèles par défaut : OpenRouter `openai/text-embedding-3-large` (`index.js:159` — le plus gros/pas le moins cher de sa famille), Ollama `mxbai-embed-large` (`:165`), ElectronHub `text-embedding-3-small` (défaut builtin, `builtin-embedding.js:170`), Transformers local sinon. Contrainte dure : un modèle = une dimension = **une collection ne peut pas mélanger les modèles** — tout routing doit se décider à la création.
- Insert « finish after run end » payé même si la réponse part sans mémoire (`eventbase-workflow.js:180-187,755-759`).

#### 8.1.4 Caches et réutilisations existants (à ne pas reproposer)

| Mécanisme | Portée | Limite |
|---|---|---|
| Cache embedding exact 256 LRU + single-flight | requêtes (+ WebView hors `skipCache`) | pas les inserts plugin/serveur |
| Réutilisation recherche swipe/regenerate (`eventbase-search-reuse.js`, clé = empreinte chat + textes + collections + settings scalaires, TTL 5 min, epoch d'invalidation) | **EventBase + planner + routeur** (le `turnSearch` entier) | **pas le pick LoreBase** (tourne en parallèle, `prepareLoreBesideRetrieval`, `lorebase-reply.js:462-472`) ; 1 seule entrée |
| Registre de fenêtres extraites / unfinished (empreintes persistantes) | extraction | par collection ; invalidé par `read again` |
| Clés/vecteurs LoreBase stockés (skip si présents) | génération de clés, vecteurs, imports | par uid, pas par hash de contenu |
| Prompt-cache fournisseur (TOC en fin de système, sélections d'abonnés) | pick LoreBase (partage journalisé), thread-pick | dépend du fournisseur ; non mesuré pour extraction/planner routeur |
| Décisions StoryArc stockées (`story_links`), passe = non-décidés | liens | — |
| Pool Jev prélilé par recherche >100 entrées | Jev | inactif ≤100 |
| Fallbacks déterministes : coupe par règle (tournée ordinaire), recyclage sans liens (`selectWithoutLinks`), pre-search si planner/routeur en échec | lecture | modèle du « zéro-LLM partiel » (§8.5) |

Gardes-fous déjà présents (à ne pas confondre avec des bugs) : window-record anti-doublon d'extraction, settle-lag anti-re-roll (`index.js:302-310`), search-reuse swipe, cache embedding query exact/single-flight, hedge-loser Standard mis en file
(`call-queue.js:21-24`), estimations de coût affichées avant link-pass (`story-arc-links.js:358-373`) et read-again (`eventbase-read-again.js:83-159`), arrêt des liens après 10 échecs.

Appels annexes à la demande (site 21-24, inventaire complet en annexe §14) : tests de connexion chat/Jev/embedding par clic (prompt fixe ~15 tok cap 1024 timeout 60 s ; Jev 1 question fabriquée 30 s ; embedding texte fixe) — hors `modelCallQueueOf` et sans
signal, bouton désactivé pendant l'essai (`connection-rows.js:223-237`) ; diagnostics/preview/API (mêmes chemins que planner/router/embeddings, chaque test repaie même texte identique, voir B10) ; édition d'événement (1 texte ré-embeddé, pas le cache query) ;
fork (copie vecteurs parent, 0 LLM/embedding, échoue proprement si vecteurs manquants — bon garde, `eventbase-fork.js:196-203`) ; prix OpenRouter (pas un LLM) : GET liste modèles complète à l'ouverture des dialogues link-pass/read-again, ni cache, ni timeout,
ni signal (`openrouter-model-price.js:21-35`).

### 8.2 Quantification

#### 8.2.1 Modèle de référence de la note 09 (100 tours = 200 messages)

Hypothèses explicites de la note 09 : 200 messages ; extrait moyen ≈ 900 tok/fenêtre ; scène LoreBase ≈ 2 400 tok ; TOC LoreBase 80 entrées ≈ 2 600 tok de lignes ; titres+clés Jev ≈ 45 tok/question. Ce sont des hypothèses de calcul, pas des mesures — les
formules sont celles du code.

| Poste | Appels /100 tours | Tokens entrée /100 tours |
|---|---|---|
| Extraction (100 fenêtres × (3 500 + 900)) | 100 (+ renvois échecs) | ≈ 440 000 |
| StoryState (33 × ~3 300) | 33 | ≈ 110 000 |
| Routeur StoryArc (100 × ~1 200) | 100 | ≈ 120 000 |
| (ou planner AgentMode : 100 × (1 700 + ~2 600 récents)) | 100 | ≈ 430 000 |
| Jev (100 × (2 400 + 80×45)) | 100 décisions | ≈ 600 000 (tarif décisions ≠ chat) |
| (ou pick High : 100 × ~15 000 fixture, ~2/3 cachés si fournisseur compatible) | 100 | ≈ 1 500 000 bruts / ~500 000 non-cachés |
| Liens (nouveaux événements, ~150 évts × 1 810) | ~30 lots de 5 | ≈ 270 000 |
| Embeddings requêtes (2-6 textes/tour, hors hits cache) | 200-600 textes | ≈ 100 000-300 000 tok embed |
| Embeddings inserts (~150 évts × ~250 tok) | ~3-150 requêtes selon batch | ≈ 40 000 tok embed |

Lecture de la note 09 : extraction, pick LoreBase et liens dominent les tokens chat ; routeur/planner dominent le nombre d'appels par tour en lecture.

#### 8.2.2 Quantification de la note 02 (synchro de 100 messages = 50 fenêtres)

Hypothèses explicites de la note 02 : messages RP ~1 000-2 000 car. ; 50 fenêtres.

- **Extraction LLM : 50 appels.** Fixes template ~3 492 tok + excerpt ~250-1 000 tok (+reasoning ≤300 tok) ≈ 4,0-4,8 k tok in/fenêtre → **200-240 k tok in**. Dont **~175 k tok in de template seul** (50 × 3 492). Sortie typique 0-3 events ≈150-600 tok/fenêtre → 7,5-30 k out ; plafond 2048×50=102 k si le modèle reasoning ignore l'effort et brûle le cap (échec model_config seulement si contenu vide, `llm-provider-call:589-610`).
- **Embeddings d'insert :** events stockés (après filtre importance ≥3) 0-150, typiquement 50-100 → 50-100 textes (~200-400 tok chacun ≈ 10-40 k tok d'embedding, non comptés dans `vectfox_llm_call_finished`). Requêtes : distant ~17 POST ; droit local Ollama/Transformers/llamacpp/Kobold : 50-100 POST séquentiels d'1 item (`vector-api.js:466-476,559-566`).
- **Échecs :** fenêtres en premier échec ≤8 sans progrès : jusqu'à ×3 appels (24 appels pour 8 fenêtres fautives) ; fenêtres déjà unfinished : ×1/run mais retentées à chaque run autosync.
- **StoryState activé :** run en bloc → 1 update en fin de run (~4,7 k in / ≤1 k out). Rebuild complet sans note (manuel) : 100 msgs ×~1,5 k car. / 14 k par chunk ≈ 9-15 appels ≈ 40-70 k in / ≤9-15 k out, tout perdu si échec en cours.
- **StoryArc links auto** (si passe préalable) : nouveaux events ≤50 → ceil(50/5)=10 appels batch ≈ 90 k in / 16 k out (mesure code) + 50 embeddings candidats. >50 nouveaux : 0 auto (attente manuelle).
- **Links manuels sur ~75 events :** 15 appels ≈ 136 k in / 24 k out.
- **Entity-Lore auto** (si on) : 1-2 name-check + ≤5 entries (jusqu'à 30 k tok in/entry en slice unique) + clés ≤5 + vecteurs — ordre de grandeur 10-150 k tok in selon ancienneté, très variable.

**Total synchro 100 msgs (EventBase seul, nominal, note 02) :** ~50 appels LLM extraction + ~17-100 requêtes embedding insert ; ~200-280 k tok LLM in, ~10-40 k out. Avec links auto + StoryState : +10 appels / +90 k in. C'est le template qui domine.

#### 8.2.3 Contradiction tranchée : coût de synchro (note 02) vs modèle (note 09)

**Les deux chiffres sont vrais, ils ne comptent pas la même unité.**

- La note 02 compte **100 messages = 50 fenêtres** (fenêtre de 2 messages, overlap 0) → 50 appels, ~175 k tok de template.
- La note 09 compte **100 tours = 200 messages = 100 fenêtres** (auto-sync 1 tour = 2 messages) → 100 appels, ~350 k tok de template, ~440 k tok d'entrée totale avec extrait moyen 900 tok.

**Chiffre retenu par ce rapport (justifié) :** le modèle de la note 09, ramené aux deux unités pour éviter toute confusion :

| Unité | Fenêtres | Template seul | Entrée extraction totale (modèle) |
|---|---|---|---|
| 100 messages | 50 | ~175 k tok (50 × ~3 492-3 500) | **~200-240 k tok** (note 02, excerpt 250-1 000 tok/fenêtre) |
| 100 tours (200 messages) | 100 | ~350 k tok (100 × ~3 500) | **~440 k tok** (note 09, extrait moyen 900 tok/fenêtre) |

L'écart apparent (~200 k vs ~440 k) vient pour moitié de l'unité (100 msgs vs 100 tours) et pour le reste de l'hypothèse d'extrait (250-1 000 tok/msg-fenêtre en note 02 vs 900 tok/fenêtre en note 09 — compatible : 900 est dans l'intervalle 250-1 000 +
reasoning). **Le chiffre à citer est donc : ~3 500 tok fixes par fenêtre, soit ~175 k tok /100 messages et ~350 k tok /100 tours, avant extrait.** Toute comparaison future doit fixer l'unité (messages ou tours) et l'hypothèse d'extrait. Le gain de régime
annoncé en tête de la note 09 (**−45 à −65 % des tokens LLM entrants et −35 à −55 % des appels** avec R1+R2+R3+R5+R6+R7, features toutes activées) est un modèle, pas une mesure — à recalibrer avec R4 (§8.4).

#### 8.2.4 Par réponse (hors génération principale ST, note 02)

| Mode | Appels LLM VectFox | Embeddings query | Tokens LLM in approx. |
|---|---|---|---|
| Base seul | 0 | 2 typique (keyword + searchText), 5 max pièces ; 0 si search-reuse hit | 0 |
| + AgentMode | +1 planner | +≤6 (queries) | +2-4,5 k in, ≤2 k out cap |
| + StoryArc ordinaire | +1 router | pool recette ≤4 pièces (souvent cache-hit keyword) | +0,5-2 k in |
| + StoryArc question passée | +router + thread-pick (+ block-cut si long) = 2-3 | idem | +2-15 k in, caps 9 k×3 |
| + LoreBase Jev (≤100 entrées) | +1 Jev decisions | 0 pool | state 6 msgs non capés + ≤100 questions ≈1-6 k tok |
| + LoreBase Jev (>100) | +1 Jev | +2 textes en 1 batch | idem |
| + LoreBase High | +1 pick | 0 | TOC (30 tok/entrée) + scène 6 msgs non capée ≈1-10 k in, ≤9,5 k out cap |
| Cumul max (StoryArc passé + High/Jev + ghosting autosync avant réponse) | 1 extraction (tour settlé) + 3 StoryArc + 1 LoreBase = jusqu'à 5 appels payants autour d'une seule réponse | ~4-19 textes (cache/dédup exacts réduisent) | ~15-35 k tok in hors prompt principal |

Les injections dans le prompt principal (retrieval, Summarizer, StoryArc block, CoreFacts, StoryState) ajoutent ~3-15 k tok par réponse au coût de génération ST, invisibles dans le rapport VectFox.

### 8.3 Les retries, le pire cas non borné (synthèse)

En régime normal, les retries coûtent 0. En panne fournisseur, ils multiplient la facture d'échecs :

- extraction ×3 (passes de renvoi, §8.1.1) ;
- clés LoreBase ×3/entrée (§8.1.2-G) ;
- liens StoryArc jusqu'à ~12 appels par lot de 5 (§8.1.2-E) ;
- embeddings d'insertion ×4 (retry) × hedge concurrent ×3 (workflow), plus ×3 transport Qdrant (M11) — §8.1.3.

Aucun budget LLM dur n'existe. Le seul frein est un rate-limit de débit (`generation_rate_limit_calls`, défaut **0 = désactivé**, `src/index.js:151`, voir B11).

### 8.4 Propositions déterministes R1-R13, classées par ROI

Convention effort (note 09) : **S** < 1 j, **M** 2-5 j, **L** > 1 sem (ordre de grandeur développement+tests dans ce codebase). « Gain » = réduction du poste concerné, en régime courant sauf mention contraire. Chaque mesure donne principe, économie estimée,
risque qualité, garde-fou, effort.

#### R1 — Étendre la réutilisation swipe/regenerate au pick LoreBase · Immédiat · ROI maximal

- **Principe :** même clé exacte que `eventbase-search-reuse.js` (empreinte chat + scène + signature TOC/livres + settings scalaires + epoch d'invalidation), appliquée au résultat `ReplyLore` (picks Jev ou Luna). La scène d'un swipe est *par construction* identique à celle du tour précédent (le message remplacé est exclu, `lorebase-scene-core.js:20-23`) : le pick est donc strictement le même calcul repayé.
- **Où :** `lorebase-reply.js:407-422,462-472` (`prepareLoreForReply`), réutiliser `shared/eventbase-search-reuse.js` (généraliser en `generation-reuse` à deux entrées ou une deuxième clé dans le module).
- **Économie estimée :** **100 % des appels pick/Jev des swipes et regenerates** (et des « essaie un pick » répétés à scène inchangée). Part typique des RP (hypothèse 10-30 % des générations) → **−10 à −30 % des appels LoreBase**, −100 % sur le post le plus coûteux en tokens (TOC complète).
- **Risque / garde-fou :** quasi nul si la clé inclut livres/clés/vecteurs (epoch bump sur édition de livre, comme pour les collections). Métrique : compteur hits/miss déjà journalisable au `lifecycle`.
- **Effort : S.** C'est le mécanisme existant le plus rentable non appliqué. Corrige B8/B10.

#### R2 — Gate déterministe avant routeur StoryArc **et** planner AgentMode · Immédiat (shadow) puis enforcement

- **Principe :** un détecteur pur (nouveau `shared/past-reference-core.js`) classant le message utilisateur en 3 zones à partir de signaux mesurables : (a) **sûrement scène** — pas de « ? », pas de mot de passé (remember/why/how did/first/last/before/ago + équivalents FR/JA/KR/ZH du module i18n existant), pas de pronom de parenté/référence (« your father »), aucun nom du casting connu (noms extraits des événements stockés + speakers + titres d'entrées, recherche par sous-chaîne comme `eventNamesSubject`, `story-arc-core.js:335-337`) → forme `scene` (StoryArc) ou skip planner (AgentMode) **sans appel** ; (b) **sûrement passé** — question + marqueur de passé ou nom du casting → recette avec sujet = nom détecté, routeur/planner sauté ; (c) **ambigu** → appel LLM actuel (comportement inchangé).
- **Où :** `agentic-retrieval.js:586` (routeur, à côté du shortcut existant), `:277-292`/`_searchPlannedQueries` (planner) ; casting via `listStoryEvents`/index de sujets déjà maintenu (`changedSinceLabels`).
- **Économie estimée :** le routeur écrit lui-même que « la plupart des messages portent l'histoire en avant » (`story-arc-core.js:176`) → estimation **−60 à −85 % des appels routeur**, **−30 à −50 % des appels planner** (messages courts/génériques « continue », actions dialoguées), à tokens constants par appel restant. Sur 100 tours : ~70 appels routeur évités, ~40 planner évités.
- **Risque / garde-fou :** faux « scene » = perte de la recette, mais le pre-search + StoryState + CoreFacts restent (dégradation douce déjà prévue). Métrique obligatoire : mode shadow ≥ 1 semaine — taux d'accord gate↔routeur LLM sur les journaux `debug.storyArc` existants ; enforcement seulement si désaccord < seuil (p. ex. <2 % de faux-scene). Lexiques multilingues = coût principal (réutiliser les listes i18n ; par langue de la fenêtre, repli « ambigu → LLM » par défaut — limite §8.6).
- **Effort : M** (détecteur + lexiques + shadow). Corrige B6a/B6b.

#### R3 — Extraction : fenêtres adaptatives par budget de tokens (ou batching) · Immédiat/Moyen, plus gros gisement

- **Principe (variante A — recommandée, sémantiquement la plus simple) :** remplir la fenêtre jusqu'à un budget d'extrait (p. ex. ~2 500 tok estimés via `searchTokens`), frontières = tours/messages entiers, min 2 messages, max ~10 ; `max_events` et `max_tokens` de sortie mis à l'échelle du nombre de messages (actuel : 3 évts/2 048 tok fixes). Le prompt fixe (3 500 tok) est amorti sur 3-5× plus de contenu. **Variante B (batching) :** garder les fenêtres de 2 mais concaténer 3-4 fenêtres dans **un** appel avec séparateurs étiquetés et tableau par fenêtre — préserve la granularité d'empreinte, perd l'isolation d'échec (fallback par fenêtre déjà éprouvé côté liens, `story-arc-links.js:247-258`).
- **Où :** grille de fenêtres `eventbase-window-grid-core.js:26-66`, dispatch `eventbase-workflow.js:377-378,604-656`, bornes lues dans `extractor:427,186` ; estimation existante `extractionInputTokensOf`.
- **Économie estimée :** appels d'extraction **−60 à −75 %** (100 → 25-40 pour 200 messages), tokens fixes **−210 à −260 k par 100 tours** dans le modèle §8.2.1 (−55 à −65 % des tokens d'entrée d'extraction ; l'extrait lui-même est payé une fois dans les deux cas, overlap 0). Variante B : −66 à −75 % du fixe, appels −66 à −75 %.
- **Risque / garde-fou :** (i) truncation par `max_events` → mise à l'échelle obligatoire ; (ii) rappel par fenêtre (événements noyés) → métrique : comparer événements/message et distribution d'importance avant/après sur chats fixtures, shadow en comptant les `[]` renvoyés (`extractor:489-492`) par taille de fenêtre ; (iii) sorties coupées au plafond → repli automatique sur fenêtres de 2 pour les fenêtres concernées (mécanisme de renvoi existant). La couche prompt-cache fournisseur peut déjà rabattre une partie du fixe : mesurer `cached_tokens` d'extraction (R4) avant de fixer l'objectif $.
- **Effort : M** (variante A) / **M-L** (variante B, parsing par fenêtre). Corrige B1.

#### R4 — Ledger interne + budgets durs par feature · Immédiat, prérequis de mesure

- **Principe :** brancher un agrégateur interne sur le listener existant (`setLlmCallFinishedListener`, `index.js:109`) : compteurs par feature (appels, tokens prompt/complétion/cachés, échecs) en mémoire de session + résumé `lifecycle` ; plafonds optionnels par feature/chat (appels et/ou tokens par fenêtre glissante) au-delà desquels la feature dégrade dans l'ordre sûr : planner→pre-search, routeur→`scene`, pick→picks BM25 déterministes (§8.5), StoryState→note figée, liens→undecided, extraction→fenêtre reportée (unfinished existant). Journaliser aussi les compteurs de décision des gates R2/R3/R6 (fenêtres sautées, résultats `[]` LLM). Corriger au passage l'imputation StoryState→`eventbase` (`story-state.js:295`) pour un ledger par feature fidèle.
- **Où :** `llm-call-report.js:51-63,119-126`, `index.js:109` ; points de dégradation déjà tous prévus (fallbacks §8.1.4).
- **Économie estimée :** 0 en régime normal (par construction) ; **−100 % de la dérive en incident** : extraction ×3, clés ×3, liens ×12, retries embeddings — les multiplicateurs de panne deviennent des postes bornés. Valeur principale : rend R2/R3/R6/R7 mesurables et réglables.
- **Risque / garde-fou :** aucun risque qualité si les plafonds sont opt-in/avertissants d'abord (mode « alerte seule » par défaut).
- **Effort : S-M.** Corrige B12 (avec le rapport des embeddings, §12 Phase 1).

#### R5 — StoryState : gate par types d'événements + alimentation depuis les événements structurés · Immédiat

- **Principe :** (a) ne déclencher la mise à jour que si les fenêtres écoulées contiennent au moins un événement de changement d'état (`location_change`, `character_state_change`, `item_acquired/lost`, `relationship_change`, `faction_change`, `death`, `promise_or_oath` — vocabulaire fermé `eventbase-schema.js:23-42`) **ou** un nom nouveau ; sinon accumuler `pendingWindows` (mécanisme déjà en place, `story-state.js:636-642`). (b) Alimenter le prompt avec les lignes structurées des événements de la période (summary/cause/result/champs, déjà extraits et payés une fois) plutôt que le texte brut plafonné à 14 000 car. — même pattern que Entity-Lore §H. Sélection déterministe : ordre chronologique, cap ~6 000 car., priorité aux types ci-dessus.
- **Où :** `onExtractionRun`/`_runUpdate` (`story-state.js:380-410,627-647`) ; les fenêtres traitées sont connues du workflow (`windowsProcessed` + ids insérés) — leur type est dans les événements stockés.
- **Économie estimée :** appels **−50 à −70 %** dans les chats voyage/dialogue (hypothèse : 30-50 % des fenêtres sans événement d'état) ; tokens/appel **−40 à −60 %** (brut 14 000 car. ≈ 3 500 tok → lignes d'événements ~1 500-2 000 tok). Compose avec R4 (le rebuild reste possible manuellement).
- **Risque / garde-fou :** note SITUATION possiblement périmée d'un lieu si le gate rate `location_change` — ce type est dans la liste toujours-inclusive, et les événements sont produits par le même LLM qui aurait alimenté la note : le risque est borné aux erreurs d'extraction elles-mêmes (déjà payées). Métrique : longueur d'avance de la note (fenêtres de retard max observées), plafond dur de retard (p. ex. forcer à 10 fenêtres).
- **Effort : S-M.** Corrige B9 (partiellement : pas le checkpoint rebuild).

#### R6 — Liens StoryArc : gate déterministe « aucun lien plausible » + cap candidats · Immédiat

- **Principe :** avant l'appel, pour chaque événement : s'il n'a **aucun** candidat partageant un nom structuré (characters/locations/items/concepts — champs déjà stockés sur les points) **et** similarité cosinus max < seuil (vecteurs déjà lus, `nearestByVector` retourne déjà les similarités, `story-arc-links-core.js:229-243`) **et** pas de continuation de scène récente (les 3 récents déjà inclus), alors écrire `story_links=[]` **décidé** sans LLM. Pour les autres, plafonner les candidats aux partages de noms ou cosinus ≥ seuil (cap ~6 au lieu de 13). Le prompt dit lui-même que « no links » est la réponse fréquente et correcte (`links-core:49`).
- **Où :** `_candidatesFromStoredVectors` (`story-arc-links.js:321-325`), `_linkEvents` (`:214-232` — le chemin « zéro candidat → décidé sans appel » existe déjà), seuils à calibrer sur la passe mesurée (métriques de couverture `measureStoryLinkCoverage` déjà affichées).
- **Économie estimée :** si 40-60 % des événements finissent sans lien (hypothèse à confirmer par `linkedCount/decidedCount` sur collections réelles), appels **−40 à −60 %**, tokens des appels restants **−30 à −45 %** (13→~7 candidats ≈ 1 810 → ~1 100 tok/événement). Sur la référence du code (1 437 évts) : ~2,6 M → ~1,1-1,4 M tok entrée.
- **Risque / garde-fou :** faux « aucun lien » = thread cassé (les recettes retombent sur le pool de recherche, acceptable). Garde-fou : mode shadow (gate calculé, appel quand même fait, journal des désaccords), seuil cosinus choisi pour un taux de faux-négatifs mesuré <1-2 %.
- **Effort : S-M.**

#### R7 — LoreBase : pré-filtrage systématique + early-exit par score décisif · Moyen, gros gain si gros lorebooks

- **Principe :** généraliser à ≤100 le pool vectoriel déjà construit pour >100 (`searchReplyPool`, 2 embeddings + recherche conjointe) : **force-include** des entrées dont titre/clés apparaissent verbatim dans la scène (même logique d'ancrage que `extractQueryKeywords`/anchor boost), union avec top-K BM25 local (titres+clés+descriptions déjà en mémoire de session, `lorebase-keys.js:40-43`) et top-K embedding, puis : Jev interrogé sur `min(entrées, max(25, pickVisé×4))` au lieu de 100 ; High Accuracy ne reçoit en TOC que les mêmes venues (structure TOC-en-fin préservée pour le prompt-cache). **Early-exit :** si le 1ᵉʳ score (BM25×embedding normalisés) dépasse un seuil **et** marge sur le 2ᵉ, injecter les picks déterministes sans appel (budget lore inchangé).
- **Où :** `loreForReplyByJev` (`jev-core:124-152`, abaisser/supprimer le seuil `POOL_SEATS` en fonction du nombre réel), `loreForReply` (`reply-core:295-304`) + `tableOfContents` (filtrée en amont), `searchReplyPool` (`lorebase-vectors.js:284-303`) promue au chemin commun.
- **Économie estimée :** tokens du pick ≈ linéaires en entrées présentées. À 80-100 entrées : Jev questions 100→~30 = **−60 à −70 % des tokens d'entrée Jev** ; High TOC 200→40 lignes = **−80 % du prompt non-caché**. À <30 entrées : gain ~0 (le gate ne doit rien changer). Early-exit : −30 à −50 % des appels restants sur les tours « nom attendu » (spéculatif).
- **Risque / garde-fou :** rappel du pick (le risque historique qui a motivé Jev : pertinence sémantique latente invisible au BM25 — mitigé par l'union embedding). Métrique : le tester LoreBase enregistre déjà picks, rangs et notes Jev (`lorebase-reply.js:202-211,327`) → shadow obligatoire : mesurer les `yes>0,25` / picks Luna tombant **hors pool** ; enforcement sous seuil de perte <1 %.
- **Effort : M.** Corrige B8.

#### R8 — Planner AgentMode : early-exit « pre-search suffisant » + compaction déterministe des tours récents · Moyen

- **Principe :** (a) évaluer le pre-search **avant** le planner (il est rapide et ses embeddings sont cachés) : si topK plein avec scores ≥ seuil et marge, sauter le planner (le parallélisme actuel, `agentic-retrieval.js:198`, est le seul coût : la latence du planner quand il est nécessaire). (b) Compacter l'entrée planner : tours anciens tronqués aux lignes citées/nommées (entités connues + guillemets + première/dernière phrases) au lieu de 3 500 car./tour uniformes.
- **Économie estimée :** appels planner **−40 à −70 %** selon le taux de tours « suffisants » mesuré en shadow ; tokens/appel **−30 à −60 %** quand les réponses sont longues (3 tours × 3 500 car. ≈ 2 600 tok → ~1 200 tok).
- **Risque / garde-fou :** perte des sièges planner ajoutés (le design garde tous les sièges du pre-search de toute façon, `:208-217`) ; métrique : sièges ajoutés/tour et leurs scores en shadow ; seuil réglé pour perdre <5 % des sièges ajoutés à score significatif.
- **Effort : M** (sérialisation partielle pre-search→gate).

#### R9 — Mémoïsation par hash au-delà du cache embedding · Immédiat situationnel

- **Principe :** cache persistant (par collection) clé = SHA-256(prompt fixe-template hash + extrait normalisé + modèle + paramètres de sortie) → réponse parsée, pour : extraction (couvre `read again` de stretches inchangés, reprises après échec d'insert, backfill après reset de collection avec mêmes fenêtres), clés (hash du contenu d'entrée → clés, déduplique les entrées identiques multi-livres), et — en session seulement — planner/routeur par hash de (message + empreinte des tours récents + settings), là où la réutilisation de recherche complète ne s'applique pas (époque invalidée par une écriture sans rapport).
- **Où :** extraction — à côté du registre de fenêtres (`eventbase-store.js`, champs `source_message_hashes` déjà présents sur chaque événement) ; clés — `lorebase-keys.js:265` (étendre le critère de skip au hash de contenu) ; planner/routeur — `eventbase-search-reuse.js`.
- **Économie estimée :** **100 % sur les fenêtres/appels répétés à l'identique**, 0 % en régime auto-sync pur. Gain réel = scénarios de re-vectorisation, reprise, read-again (un read-again complet sur chat de 1 400 messages ≈ 700 fenêtres ≈ 3 M tok évitables si rien n'a changé).
- **Risque / garde-fou :** la clé doit inclure modèle + template (un changement de modèle ne doit jamais servir une vieille réponse) ; jamais cacher les échecs. Risque qualité nul à clé exacte.
- **Effort : S-M.** Corrige B10 (partiellement).

#### R10 — Smallest-model routing par complexité mesurable · Spéculatif ($), moyen

- **Principe :** classer chaque appel par des features déjà calculées — tokens d'entrée estimés, nombre de noms nouveaux, présence de dialogue/combat (types détectés), longueur — et router : routeur/thread-pick/block-cut/name-check/planner simple → modèle économique configuré ; extraction courte/dialoguée, liens, pick High → modèle actuel. Prix comparés via `readOpenRouterModelPrice` (déjà branché sur l'extraction read-again/liens) pour afficher l'économie attendue. Prérequis : un 2ᵉ slot modèle optionnel par consommateur (« modèle simple ») — les connexions/profiles existent déjà.
- **Économie estimée :** en tokens, **0** ; en $, le ratio de prix entre paliers (typiquement 3-10× entre luna-class et mini-class) appliqué à la part routée (hypothèse 40-70 % des appels de classification) → **−50 à −80 % sur le $ de ces postes**. Fortement dépendant du fournisseur/modèles choisis : à chiffrer avec les prix réels lus par l'outil existant.
- **Risque / garde-fou :** qualité du routage bas — métriques par poste déjà observables (taux de JSON illisible, accords gate R2, shadow picks R7) ; routage désactivable, défaut = modèle actuel.
- **Effort : M.** Aucune recommandation « améliorer le prompt » : le mécanisme est un aiguillage mesurable par features déjà calculées.

#### R11 — Embeddings : hedge adaptatif + plafond total de tentatives · Immédiat, pire-cas

- **Principe :** (a) piloter le hedge et les retries d'insert par la latence **mesurée** du fournisseur (les métriques `recordInsert/recordQuery` existent, `backend-registry.js`) : seuil de hedge = max(15 s, p95 mesuré) et hedge désactivé pour les petits batchs dont le p95 est < seuil/2 ; (b) **budget global de tentatives** par batch d'insert (compteur partagé entre `retry()` ×4 et le retry workflow ×3, p. ex. 6 requêtes max) au lieu du produit actuel (12) ; (c) dédoublonner les textes embeddés *identiques* dans un même insert (hash exact, y compris inter-livres LoreBase) avant envoi.
- **Où :** `vector-api.js:198-353,356-390,487-548`, `eventbase-workflow.js:761-807`.
- **Économie estimée :** en régime sain ~0 ; en incident fournisseur, **−50 % des requêtes dupliquées payées** (hedges-perdants facturés) et borne dure sur le pire cas. (c) : −100 % des doublons exacts dans un batch (faible en régime, réel sur re-vectorisations partielles).
- **Risque / garde-fou :** un hedge trop tardif rallonge les stalls (c'est son tradeoff) — métrique : durée d'insert p95 par provider déjà journalisée ; garder le bypass hedge-fatal actuel.
- **Effort : S.** Corrige B4/M11.

#### R12 — Gate heuristique zéro-événement avant extraction · Spéculatif, risque le plus élevé

- **Principe :** ne payer l'extraction que si la fenêtre porte un signal d'événement : noms propres **nouveaux** vs casting connu, verbes de changement (lexique multilingue : arrive/part/meet/give/kill/find/promise/…) ou forme négative/chiffre/date, dialogue cité substantiel. Fenêtre sans aucun signal **et** courte (< ~400 car.) → enregistrée extraite-zéro-événement sans appel. **Shadow obligatoire :** le taux de fenêtres où le LLM répond `[]` est déjà observable (`extractor:489-492`) — c'est la vérité terrain du gate ; ne l'enforcer que si le gate prédit `[]` avec une précision ≥99 % mesurée.
- **Économie estimée :** si 20-40 % des fenêtres RP sont du remplissage sans signal (hypothèse), appels d'extraction **−20 à −40 %** en plus de R3 — mais les deux se composent mal (R3 amortit déjà) : gain incrémental réel plutôt **−10 à −25 %**. À noter : le prompt actuel ordonne explicitement « la conversation ordinaire EST extractible » (`prompts-i18n.js:643-650`) — le gate contredit cette politique produit si mal réglé.
- **Risque / garde-fou :** **perte permanente** (fenêtre marquée extraite). Garde-fous : exigence de signaux cumulés nuls, fenêtre courte seulement, liste d'exceptions (toute citation, tout chiffre, tout nom nouveau force l'appel), métrique shadow = faux-zéro mesuré avant tout enforcement.
- **Effort : M** (lexiques multilingues = l'essentiel).

#### R13 — `maxTokens` dimensionnés par la tâche (borne de sortie) · Immédiat, gain d'échec

- **Principe :** les plafonds actuels financent l'allocation thinking pour tous les cas : clés 11 000 tok pour ~6-40 clés courtes, entités 14 000, pick 9 500, StoryArc 9 000/appel, routeur inclus. Les rendre proportionnels : clés `3000 + allowance` où l'allowance thinking ne s'ajoute que si l'effort effectivement envoyé peut penser (`reasoningEffort=null/default` → allowance ; `none` → 0, le code sait déjà détecter le budget brûlé, `llm-provider-call.js:145-160`) ; routeur et thread-pick plafonnés à ~1-2 k (réponses `{shape,subject}`/`{threads}` de quelques dizaines de tokens) ; block-cut proportionnel aux lignes.
- **Économie estimée :** tokens **réels** ~0 quand le modèle ne pense pas ou répond court (facturation à l'usage) ; économie réelle = **les échecs** : une entrée à 11 000 tok qui brûle son plafond en thinking puis retry ×3 = 33 000 tok perdus → ramenés à ~3 000-6 000. C'est un coupe-circuit, pas un gain de régime.
- **Risque / garde-fou :** commentaires du code (issues #18/#38) — un plafond trop bas sur modèle thinking = JSON tronqué = perte de fonction ; d'où le conditionnement à l'effort envoyé et un plancher (2 000 tok) + les compteurs R4 pour détecter les tronquatures (`_budgetSpentWithoutAnswerDetail`).
- **Effort : S.**

### 8.5 Mode « zéro-LLM » dégradé — inventaire (déjà faisable à ~80 %)

Composants **sans aucun appel LLM** déjà présents ou trivialement déterministes ; un interrupteur global « mode économique » ne ferait que les composer :

| Fonction | Chemin normal | Dégradé zéro-LLM (existant ou trivial) |
|---|---|---|
| Retrieval EventBase | embedding + rerank | BM25 local sur textes stockés (`bm25-scorer.js`, `extractQueryKeywords` 30-70 mots-clés), sparse natif Qdrant ; réutilise les chunks déjà listés |
| Planner / routeur | 1 appel/tour | sauté → pre-search (fallback actuel) ; coupe par règle déjà en place |
| Recettes StoryArc | walk sur liens | `selectWithoutLinks` (pool + règles temporelles) |
| Liens | appels par lot | non-décidés (les recettes retombent sur sans-liens) |
| Pick LoreBase | Jev/Luna | clés natives SillyTavern (les entrées non sélectionnées restent décidées par ST) ou picks BM25 sur titres+clés dans le lore budget (fonction `withinLoreBudget` inchangée) |
| StoryState | rewrite LLM | note figée, ou note-template déterministe depuis les derniers événements structurés (section SITUATION = dernier `location_change`) |
| Extraction | LLM/fenêtre | **aucune** — les fenêtres restent unfinished (comportement actuel en panne) ; c'est le seul poste sans substitut déterministe de qualité |
| Clés / Entity-Lore | LLM | différés (entrées existantes inchangées) |
| Embeddings requête | provider distant | mode BM25-only ci-dessus (0 embedding) ou provider local déjà supporté |

Économie du mode : **100 % des appels LLM**, et les embeddings si BM25-only. C'est un plancher de coût et un mode résilience, pas une recommandation par défaut (perte de qualité extraction/pick assumée).

### 8.6 Limites de cette section coûts

- Aucune télémétrie d'usage réelle dans le repo : les % sont des modèles (formules du code × hypothèses de distribution explicitées §8.2), à recalibrer avec R4 sur des chats réels.
- Le gain $ dépend du prompt-cache fournisseur (non mesuré pour extraction/planner ; fixture LoreBase ~67 % cachés) et des prix d'abonnement fournisseur ou non — R4 doit mesurer `cached_tokens` par poste avant de prioriser R3 en $.
- Les lexiques multilingues (R2/R12) sont le poste d'effort caché ; les chats FR/JA/KR/ZH sont supportés par l'extension, un gate EN-only dégraderait le service pour eux (le gate doit donc être par langue de la fenêtre, avec repli « ambigu → LLM » par défaut).
- Hors périmètre mais adjacent : les blocs injectés dans le prompt principal de génération (budget lore 4 000 tok, bloc StoryArc 10-40 lignes, summarizer ≤10 000 car.) consomment des tokens du modèle de réponse à chaque tour ; leurs plafonds existent déjà et n'ont pas été audités ici (voir 01-7 pour l'absence de budget global).

> **Encadré — Verdict de la section 8.** Le coût est dominé par trois postes : extraction (template × fenêtres), pick LoreBase (TOC × tours), liens (1 810 tok/événement, retries ×12). Le plan déterministe R1-R13 vise, en modèle, −45 à −65 % de tokens entrants
> et −35 à −55 % d'appels en régime courant, sans changer de modèle ni de prompt « qualitatif » — à condition de brancher R4 d'abord pour mesurer au lieu de modéliser.

## 9. Extensions concurrentes : matrice comparative, features à piquer, features à ne pas copier

### 9.0 Base de comparaison et méthode

Sources primaires privilégiées (README GitHub, documentation officielle SillyTavern), consultées en décembre 2026 par la note 07. Aucune feature n'est affirmée sans URL ; « non vérifié » = non lu en source primaire ou absent des sources consultées. Les
estimations d'effort sont des inférences signalées comme telles. Échelle : **S** = réutilise l'existant, days ; **M** = un module nouveau ; **L** = nouveau store/pipeline + UI ; **XL** = nouvelle architecture.

**Ce que VectTauri a déjà (référence) :** EventBase (extraction LLM par fenêtres, schéma 1.4), recherche hybride A1/A2/A3, Summarizer Injection, Ghosting, Agent Mode, StoryArc, LoreBase (Jev/High), Entity-Lore, Story State, Core Facts, Last retrieval, slash
commands `/vf-*`, API publique. Positionnement explicite (README l. 99) : « ce n'est pas un tracker d'état… associez-le à un outil dédié comme MVU ». L'annexe idées du RAPPORT-AUDIT (idées 1-8) propose déjà côté VectTauri : PageRank navigateur (1), étiquettes
current/earlier (2, livrée), ancrage temporel par règles (3), enrichissement lexical sparse alias (4), extraction consciente de la mémoire (5), trackers paresseux (6), couche chapitres/sagas (7), notes de changement pré-calculées (8). Chaque fiche signale
quand un concurrent valide ou précède ces idées.

### 9.1 Matrice comparative (note 07)

Légende : ● présent/revendiqué en source · ◐ partiel ou variante · ○ absent · ? non vérifié. « Extraction » = qui produit la mémoire ; les colonnes décrivent l'outil, pas VectTauri (colonne VectTauri = référence).

| Outil | Extraction mémoire | Store | Rappel | Inter-chats / perso | État temps réel | Hiérarchie / rollup | POV / qui-sait-quoi | History-safety (edit/swipe) | UI lecture/édition |
|---|---|---|---|---|---|---|---|---|---|
| **VectTauri** (réf.) | LLM par fenêtres → événements structurés | Qdrant / Standard | dense+sparse BM25, re-rank, AgentMode, StoryArc liens | ○ par chat (dans les lignes lues) | ◐ Story State (note) | ○ (annexe idée 7) | ○ | ◐ re-read/fork (rollback complet ? non vérifié) | Database Browser, Last retrieval |
| VectFox upstream | idem (ancêtre) | Qdrant + plugin serveur | idem + Jev LoreBase | ○ | ○ (délégué mvu-helper) | ○ | ○ | ? | Database Browser, Query Tester |
| ST-BME | LLM 2 étapes objectif+POV → graphe | OPFS/IndexedDB/SQL, par chat | vecteur+lexical+**diffusion graphe**+DPP+multi-intent, LLM rerank opt. | ○ par chat | ◐ nœuds état/règles | ● rollup/compression | ● POV char/user/objectif | ● rollback-rejeu par hash | graphe canvas, cartes rappel |
| Smart-Memory | LLM par tiers (facts/scènes/arcs/profils) | store extension par personnage | toujours-présent par budgets tiers + triggers | ● par personnage (+canon, arcs épinglés) | ● State Ledger + relations | ◐ canon (depuis arcs résolus) | ● Perspectives & Secrets | ◐ consolidations/retraits faits | panneaux par tier, graphe, checker |
| ST natif Summarize | LLM résumé glissant unique | métadonnées chat | toujours injecté | ○ | ○ | ○ | ○ | ◐ restore previous | champ éditable |
| ST natif Vectors/DataBank | chunks texte (400 car. chat) | Vectra JSON | similarité seuil 25 %, shuffle messages | ● scopes global/perso/chat (fichiers) | ○ | ○ | ○ | ○ | stats vectors |
| ST natif World Info | manuel / extensions | lorebooks JSON | clés/regex/récursion/budget, matching vecteur opt. | ● global/perso/persona/chat | ◐ timed effects | ◐ récursion | ◐ character filters | ○ | éditeur WI natif |
| Qvink Memory | LLM par message | sur le message (chat) | chronologique court/long-terme, seuil gelable | ○ par chat/profil | ○ | ○ | ○ | ● lié au message | affichage coloré, édition masse |
| Summaryception | LLM snippets delta récursifs | métadonnées chat (snippets+ sources) | toute la pile injectée (pas de sélection) | ○ (import inter-chat possible) | ◐ preset Game State prompt | ● layers 0-4 + seed | ○ | ● régénération après edit/branche | Snippet Browser arbre, preview |
| Memory Books | LLM scènes depuis plages | lorebook WI | activation WI (clés/constantes) | ◐ lorebook chat/perso/groupe | ● Side Prompts trackers | ● Scene→Epic | ◐ filtre personnages auto | ◐ masquage après mémoire | entrées WI natives |
| CharMemory | LLM toutes 20 msg → markdown | fichiers Data Bank/perso | Vector Storage natif | ● par personnage | ○ | ○ | ○ | ◐ consolidation undo | Injection Viewer, Prompt Breakdown |
| ReMemory | manuel + génération au clic | lorebook WI | clés WI **probabilistes** + pop-up fading | ◐ par livre mémoire | ○ | ○ | ○ | ○ | boutons message, slash |
| STARmem | LLM par lots buffer → faits typés | `chatMetadata` | BM25+ → **beam graphe**, zéro LLM/embeddings, traces JSONL | ○ par chat | ○ | ◐ persona RAPTOR manuel | ○ | ◐ verrou écriture, pas rollback revendiqué | Memory Viewer 5 onglets |
| MVU / MVU Helper | LLM commandes structurées → variables | `stat_data` (variables chat) | toujours injecté (état) / moteur déterministe | ○ par chat (carte) | ● cœur du système | ○ | ○ | ◐ par floor variables (à vérifier) | Status Menu Builder |
| RisuAI HypaV3 | résumés LLM de segments + vecteurs | localforage `hypaVector` | vecteurs, allocation par **ratios** + aléatoire | ◐ par personnage (activation) | ○ | ◐ summaries parents | ○ | ◐ preserveOrphanedMemory | HypaV3Modal bulk |
| Memory Layers (SAWA) | heuristique locale / LLM / manuel | extension (détail ?) | pertinence/importance/récence/fréquence/diversité, uncapped | ● chat/perso-groupe/global | ◐ couche situation | ? | ○ | ? | provenance éditable, accounting |
| InlineSummary | LLM/manuel sur plage choisie | message-summary dans le chat | le message lui-même dans le fil | ○ | ○ | ○ | ○ | ● restore originals | header extensible |

**Lecture de la matrice (note 07) :** le champ 2024-2026 converge sur quatre chantiers que VectTauri n'a pas encore : (1) **hiérarchie permanente** (Summaryception layers, Memory Books tiers, ST-BME rollup — l'annexe idée 7 est la version VectTauri) ; (2)
**graphe au rappel sans LLM** (ST-BME diffusion, STARmem beam — annexe idée 1) ; (3) **connaissance située** (POV Smart-Memory/ST-BME, `[secondhand]`, State Ledger — annexe idée 6) ; (4) **sécurité d'historique** (ST-BME rollback-rejeu, Summaryception
régénération sourcée, Qvink attache au message). L'avantage différenciant durable de VectTauri reste la combinaison **événements structurés + Qdrant dense/sparse serveur + StoryArc + LoreBase sémantique**, qu'aucun concurrent lu ne réunit ; ses angles morts
sont la mémoire inter-chats par personnage (CharMemory/Smart-Memory/Memory Layers) et l'absence de mode dégradé zéro-appel (STARmem), deux chantiers à effort très différent (**S** pour le second, **L** pour le premier).

### 9.2 Fiches par concurrent (13 fiches de la note 07 + émergents)

**1. VectFox upstream — KritBlade/VectFox (fork de VectHare).** [VectFox amont] https://github.com/KritBlade/VectFox VectTauri est un fork assumé : l'upstream est à la fois ancêtre et concurrent direct. À périmètre figé (4.1.27), VectTauri reprend « toutes les
fonctionnalités » et y ajoute shim intégré, Story State, Core Facts, Last retrieval. L'amont exige Qdrant + extension + **plugin serveur Similharity obligatoire** (`enableServerPlugins: true`, redémarrage ST), y compris pour le backend Standard. VectTauri n'a
en plus, vs upstream courant, que : aucun plugin serveur, Story State/Core Facts/Last retrieval (absents du README amont lu), clé Jev dédiée sous TauriTavern. Diff exhaustif post-4.1.27 : **non vérifié**. Effort de rattrapage : **M** continu par vague. Licence
affichée AGPL-3.0 sur la page (README mentionne aussi « GPLv3 » — incohérence à vérifier). StoryArc amont : ~1 appel LLM/msg pour les liens, potentiellement 8 000+ tokens injectés. Benchmark LoreBase revendiqué par l'auteur contre WorldsApart (40+ tests, 3
lorebooks 300+/400+/1000+ entrées) : chiffres auteur, non indépendants. Transposabilité : déjà transposé (fork) ; l'enjeu est la maintenance du delta (§6.11).

**2. ST-BME (Bionic Memory Ecology) — Youzini-afk/ST-Bionic-Memory-Ecology.** https://github.com/Youzini-afk/ST-Bionic-Memory-Ecology Le concurrent structuré le plus ambitieux : graphe de connaissances LLM, diffusion sur graphe au rappel, architecture
cognitive POV, et couche « history safety » (rollback/rejeu après édition/swipe/suppression) que VectTauri n'a pas en équivalent décrit. Extraction 2 étapes objectif + subjectif/POV, exclusion des balises de raisonnement. Rappel multi-couches : pré-filtrage
vectoriel, **diffusion sur graphe**, boost lexical, découpage multi-intentions, **échantillonnage DPP**, re-rank LLM optionnel, injection par buckets, cartes de rappel persistantes par message. Maintenance : résumés, rollup, réflexion, consolidation,
compression, **oubli actif**, le tout journalisé et réversible (undo). Pix : OPFS/IndexedDB/SQL Authority par chat (jamais partagée entre chats), Cloud Sync, backup/restore, visualisation graphe force-directed. Task presets unifiés + runtime « Agent »
optionnel (tool-calling). Limites déclarées : qualité dépendante du LLM/embeddings, CORS, coût résiduel longs chats. VectTauri n'a pas : diffusion graphe (**M**, converge annexe idée 1 / §10 HippoRAG), POV cognitif (**L**), DPP (**S-M**), history safety
rollback-rejeu (**L**), oubli/compression journalisés (**L**), stockage navigateur sans Qdrant (**L**). VectTauri a en plus : hybride serveur Qdrant, LoreBase sémantique, Entity-Lore auto, Ghosting intégré, schéma événement riche stable.

**3. Smart Memory — senjinthedragon/Smart-Memory.** https://github.com/senjinthedragon/Smart-Memory L'approche « tiers toujours présents » : faits long-terme par personnage (inter-chats), mémoire de session, résumé glissant, scènes, arcs ouverts/résolus, plus
trois couches absentes chez VectTauri : **Perspectives & Secrets** (épistémique par personnage : knows/suspects/believes/unaware/hiding, seul le bloc du personnage qui répond est injecté en privé, souvenirs non-témoignés `[secondhand]`), **State Ledger** (état
physique courant par entité, scopé chat, éditable), **Continuity Checker** avec auto-réparation (note corrective one-shot annulable). Aussi : **Canon** (prose synthétisée depuis arcs résolus + faits, portée entre chats), matrice relationnelle directionnelle
avec confiance, Entity Registry typé avec flèches de supersession, token budget par tiers + auto-tune (+15 % sur demande observée, jamais sous défauts), read-only commit/discard par chat, Test Extraction Model (3 scénarios, 5 tiers) avant engagement. VectTauri
n'a pas : inter-chats par personnage (**L**), Perspectives épistémiques (**M-L**), State Ledger (**L**, garde-fous modèles forts car ils « remplissent » les champs inconnus), Continuity Checker (**M**, le plus autonome), arcs fermés proprement (**M**), Canon
(**M**), relations pondérées (**M**), read-only (**M**), auto-tune budgets (**S-M**). VectTauri a en plus : vraie base Qdrant + StoryArc + LoreBase/Entity-Lore + Ghosting.

**4. SillyTavern natif — Summarize, Vector Storage / Data Bank, World Info.** https://docs.sillytavern.app/extensions/summarize/ · https://docs.sillytavern.app/extensions/chat-vectorization/ · https://docs.sillytavern.app/usage/core-concepts/data-bank/ ·
https://docs.sillytavern.app/usage/core-concepts/worldinfo/ Le socle intégré : résumé glissant unique (Summarize, modes Raw/Classic, Restore Previous ; doc : peut perdre des détails ou halluciner), RAG par chunks 400 car. (Chat Vectorization : requête = 2
derniers messages, seuil 25 %, réinjecte 3 messages pertinents, casse le prompt caching, choix exclusif), Data Bank (documents PDF/EPUB/web/YouTube…, 3 scopes, Vectra JSON), World Info (clés/regex, récursion, budgets, sticky/cooldown/delay, matching vectoriel
optionnel 🔗 qui remplace seulement le test de clés). Smart Context natif : « no longer maintained, not recommended ». VectTauri n'a pas : RAG documents externes (**M**), réinjection verbatim des messages sources (**M**), matching WI vectoriel natif zéro-appel
comme fallback (**S**). VectTauri a en plus : tout le reste (extraction structurée, Qdrant, StoryArc, Ghosting, Agent, LoreBase Jev/LLM, Entity-Lore, Story State/Core Facts).

**5. Qvink Memory (SillyTavern-MessageSummarize) — qvink.** https://raw.githubusercontent.com/qvink/SillyTavern-MessageSummarize/master/README.md L'anti-Summarize natif : un résumé par message, stocké sur le message, jamais réécrit par un LLM ; court-terme
rotatif + long-terme **marqué à la main** (« brain ») ; **sans embeddings ni RAG**. Chaque résumé attaché à son message : éditer/supprimer n'affecte que sa mémoire ; affichage coloré (vert court-terme, bleu long-terme, rouge hors contexte, gris exclu).
**Protection prompt-cache** : seuil d'injection gelable (N messages, N résumés, % contexte, manuel `/qm-update-injection-threshold`). Macros `{{qm-short-term-memory}}`/`{{qm-long-term-memory}}`, ~20 slash `/qm-*`. VectTauri n'a pas : granularité par message
(**M** affichage / **L** réinjectable), gel du seuil d'injection cache (**S-M**, directement applicable au bloc mémoire), long-terme manuel par message source (**S**, épingler fenêtre/message). VectTauri a en plus : rappel sémantique/hybride sur des milliers
d'événements.

**6. Summaryception — Lodactio/Extension-Summaryception (fork vadash).** https://raw.githubusercontent.com/Lodactio/Extension-Summaryception/main/README.md Pile de résumés récursifs : verbatim récent (10 tours) + Layer 0/1/2… par promotions de 3 snippets en 1
(couverture ×9, ×27…), profondeur max 5, **seed promotion sans appel LLM** à l'ouverture d'une nouvelle couche. Le summarizer reçoit tout le contexte résumé et n'écrit que le **delta narratif**. Chiffres auteur (non indépendants) : ~7 000 tours en ~14 k tokens
annoncés. **Snippets traçables** : sources + parents, régénération individuelle, suppression profonde qui « rend » ses sources, marquage ⚠️ si sources changées, Snippet Browser, import/export JSON avec sources. **Cache Maximizer** : mesure le vrai prompt via
tokenizer ST, résume seulement quand le tour suivant ne tiendrait plus. Ghostings non destructifs via `/hide` natif. VectTauri n'a pas : hiérarchie récursive permanente (**L** complet ; seed sans LLM **S**, traçabilité/régénération **M**, pacing **M** dans un
futur layer), pacing lié au contexte réel (**M**), régénération fine ⚠️ (**M** dans un layer). VectTauri a en plus : recherche par pertinence + événements structurés + LoreBase (Summaryception injecte toute la pile ; critique communauté : perte de détails fins
par re-résumé — source Reddit secondaire).

**7. Memory Books — aikohanasaki/SillyTavern-MemoryBooks.** https://github.com/aikohanasaki/SillyTavern-MemoryBooks La mémoire en lorebook éditable : scènes → arcs → chapitres → … → épopée, trackers « Side Prompts » (relation, inventaire, blessures…),
consolidation/compaction, masquage des messages traités. Tiers `Scene → Arc → Chapter → Book → Legend → Series → Epic` construits **depuis les entrées existantes** (pas le chat brut). Arc Summaries (beta) avec revue avant engagement. Modes de stockage :
lorebook lié au chat (défaut), auto-création nommée, mode manuel multi-chats ; filtre personnages inclusif auto en groupe. VectTauri n'a pas : hiérarchie stockée en lorebook (**M** si résumés publiés en WI, Entity-Lore est le précédent interne), Side Prompt
trackers génériques configurables (**M-L**, à fusionner avec annexe idée 6), sélection manuelle ►◄ au message près (**S-M**). VectTauri a en plus : hybride dense+sparse événement-fin, StoryArc chaînes, LoreBase. C'est le concurrent le plus « lisible/corrigible
» par l'utilisateur.

**8. CharMemory — bal-spec/sillytavern-character-memory.** https://raw.githubusercontent.com/bal-spec/sillytavern-character-memory/master/README.md Mémoire par personnage inter-chats en **fichiers markdown plats dans le Data Bank**, lue par le Vector Storage
natif. Extraction toutes les 20 messages, group chats = 1 fichier/membre. L'investissement est l'outillage : **Injection Viewer** temps réel, **Prompt Breakdown** par catégorie (System, carte, lorebook, Data Bank, exemples, historique) avec barre empilée,
health checks Vector Storage, Setup Wizard ~2 min, éditeur unifié (undo, find/replace), consolidation doublons preview/undo, batch-extract multi-chats, tactile/mobile. VectTauri n'a pas : Prompt Breakdown complet (**M** ; Last retrieval couvre le bloc mémoire,
pas tout le prompt ST — **non vérifié** au-delà des lignes lues), inter-chats markdown git-friendly (**L**, export seul **M**), health-check/wizard (**S-M**). VectTauri a en plus : extraction événementielle fine + hybride Qdrant sparse (CharMemory délègue au
Vector Storage natif par chunks).

**9. ReMemory — InspectorCaracal/SillyTavern-ReMemory.** https://github.com/InspectorCaracal/SillyTavern-ReMemory Le contre-modèle manuel : « Convenience, Not Automation ». Boutons par message — *Log Message* (copie + mots-clés, aucun résumé), *Generate
Memory* (résumé + clés), *End Scene* — stockés en **world info books**. Rappel **probabiliste** : activation 50 % du temps par défaut, copies « pop-up » constantes 10 %, **fading** par scène terminée jusqu'à suppression. Stickiness, profondeur d'insertion,
rate limiting/min, slash `/memory-*`. VectTauri n'a pas : trigger probabiliste + pop-up fading (**S**, gate aléatoire sur sièges secondaires), création manuelle one-click au message (**S-M** via API publique). VectTauri a en plus : extraction automatique
exhaustive + recherche sémantique/BM25 (ReMemory dépend du geste utilisateur et du matching WI à clés, assumé).

**10. STARmem — EvaL3n4/SillyTavern-STARmem.** https://raw.githubusercontent.com/EvaL3n4/SillyTavern-STARmem/blob/main/README.md Le concurrent « académique déterministe » : write = buffer chaud des réponses assistant, consolidation par lots (10 entrées ou 60
s), faits épisodiques, dédup sujet + Jaccard ≥0,7 (update plutôt qu'insert), arêtes typées `mentions/supports/same_topic/temporal_next`, verrou par chat. Read en échelle fixe : Tier 0 cache exact FNV (200 entrées), Tier 1 cache flou Jaccard ≥0,6, Tier 2 BM25+
(top 3 graines), Tier 3 expansion beam sur graphe typé (≤2 hops, beam 5) re-scorée, Floor récence×importance×maturité ; **aucun appel LLM ni embedding sur le chemin de requête** ; chaque rappel = exactly une trace (ring buffer 128, export JSONL, Memory Viewer
5 onglets). Scopes working/episodic/persona ; persona RAPTOR-like **uniquement sur demande explicite**. État dans `chatMetadata['STARmem']`, aucun sidecar ; contrôles « inertes » documentés (drift register honnête). Sources revendiquées : ByteRover, AdaMem,
MAGMA, RAPTOR adoptés ; A-MEM et Zep/Graphiti évalués et rejetés (trop faibles multi-hop RP / moteur surdimensionné). VectTauri n'a pas : rappel sans LLM ni embedding garanti (**M**, réutilise BM25 Standard + liens/entités ; converge annexe idée 1 PPR — à
arbitrer par A/B sur trace), traces JSONL rejouables (**S**), dédup sujet+Jaccard à l'ingestion (**S-M**), rebuild persona manuel (**L**). VectTauri a en plus : dense+sparse Qdrant serveur et re-rank multi-signal (STARmem est plafonné lexicalement au rappel),
LoreBase/Entity-Lore/Ghosting, extraction couvrant aussi les messages utilisateur (STARmem bufferise l'assistant seul).

**11. MVU (MagVarUpdate) & MVU Helper — MagicalAstrogy / KritBlade (tracker, pas mémoire).** https://github.com/MagicalAstrogy/MagVarUpdate · https://raw.githubusercontent.com/KritBlade/mvu-helper/main/README.md Adjacence complémentaire, pas concurrente : MVU
maintient un arbre `stat_data` mis à jour par LLM via commandes structurées ; MVU Helper ajoute un moteur de jeu **déterministe** (code sandboxé sans réseau/DOM/storage, allowlist JS) : le narrateur n'émet que des commandes `/Intent`, le moteur applique, dés
D20 réels vérifiés `rollPool()`. Appels PRE/POST chaînés, plugins GameLogic/EventPacks, Status Menu Builder. Même auteur que VectFox : la taxonomie VectFox délègue la mémoire dynamique n°4 à mvu-helper. VectTauri n'a pas (et ne doit pas avoir) : état structuré
temps réel typé (**L-XL** si interne, **déconseillé par son propre positionnement** README l. 99), moteur de règles déterministe (hors sujet mémoire). Transposabilité : **intégration** via API publique (lecteur d'événements pour tracker, ou `stat_data` lu
comme faits épinglés potentiels) — **S-M** d'interface.

**12. RisuAI (voisin hors SillyTavern) — kwaroran/Risuai ; note KoboldCpp.** https://github.com/kwaroran/Risuai · https://github.com/kwaroran/Risuai/pull/717 RisuAI intègre nativement plusieurs algorithmes mémoire interchangeables (résumé seul, vecteurs seuls,
hybride par ratios) là où ST impose de choisir une extension. **HypaMemory V3** : gestion par ratios (`memoryTokensRatio`, `recentMemoryRatio`/`similarMemoryRatio`/`randomMemoryRatio`), sélection des parents résumés, similarité sur 3 derniers messages,
**similarity correction** (brut + résumée), `preserveOrphanedMemory`, déclenchement quand les tokens dépassent le contexte. Systèmes produisent tous une sortie dans le slot `memory` (source secondaire DeepWiki, à confirmer au code pour usage critique).
KoboldCpp (backend) : panneau « Memory » = texte toujours injecté en début de prompt, Author's Note en fin, World Info à clés ; Context Shifting KV ; TextDB = RAG documentaire Lite. VectTauri n'a pas : allocation par ratios (**S-M** dans l'allocation de sièges
existante), sièges aléatoires délibérés (**S**, cousin du pop-up ReMemory), similarity correction double comparaison (**M**, valeur incertaine). VectTauri a en plus : événements structurés nommés + hybride sparse+dense Qdrant vs vecteurs seuls Hypa/Hanurai
(selon sources ci-dessus).

**13. Émergents et adjacents (fiches brèves, sources partielles).**

- **Memory Layers — SAWA-25/SillyTavern-MemoryLayers** (https://github.com/SAWA-25/SillyTavern-MemoryLayers) : installable sans plugin serveur, isolation configurable (chat/personnage-groupe/global), récupération par pertinence/importance/récence/**fréquence d'accès**/épinglage/diversité, **aucun plafond interne de tokens** (seule la fenêtre du modèle borne), comptabilité tokens visible via tokenizer du modèle actif, ancre d'identité complète avant le prompt d'histoire, couche situation avec date/heure locale exacte. Capture 3 modes : heuristique locale sans API (« remember this », faits d'identité…), LLM structuré post-réponse (≤6 enregistrements), ou manuel seul. VectTauri n'a pas : capture heuristique zéro-appel (**S-M**, converge idée 3), politique « uncapped » assumée (**S**), heure locale exacte (**S**).
- **InlineSummary — Kristyku/InlineSummary** (https://github.com/Kristyku/InlineSummary) : sélection d'une plage → résumé LLM/manuel qui **remplace la plage dans le chat** par un message-summary (originaux dans `extra`, restaurables, re-résumables), événements émis pour les autres extensions. VectTauri n'a pas l'équivalent UX « effondrer une plage en message visible » (**M**) ; intérêt surtout chats courts/manuel, redondant avec Ghosting+Summarizer sur longs chats.
- **Smart Context natif (rappel)** : déclaré non maintenu et déconseillé au profit de Vector Storage — **à ne pas transposer**.

**Gaps de la note 07 (à garder en tête) :**

- « Anubis » : aucune extension mémoire de ce nom trouvée ; Anubis désigne des modèles LLM érotiques/RP utilisés *par* ces extensions. Si une extension « Anubis memory » existe sur Discord fermé : **non vérifiée**.
- Extensions repérées mais non approfondies en source primaire (features **non affirmées**) : UwU-Memory, MemoryWeaver (patch add/rewrite/remove), Dragon Memories Manager, MemPalace (RAG + graphe), st-qdrant-memory (**non vérifié**), Arkhon-Memory-ST (pont mémoire local pip).
- Discord/Reddit 2026 : comparatifs communautaires confirmant les arbitrages d'usage (Qvink = contrôle, Summaryception = très longs chats API payante, Memory Books = lisible/éditable, VectFox = vectoriel lourd) ; chiffres de stars/compression datés et variables, non repris comme faits.
- VectTauri côté code : les « n'a pas » fondés sur README + annexe ; une absence dans le README ne prouve pas l'absence dans `src/` (cas possibles : rollback complet, persistance Last retrieval). À confirmer par grep avant de transformer un ○ de la matrice en chantier.
- Licences : plusieurs dépôts AGPL-3.0 (VectFox, ST-BME, Smart-Memory, Summaryception, ReMemory, CharMemory) vs Apache-2.0 (STARmem) et MIT (MVU) — transposition d'idées ≠ réutilisation de code ; vérifier avant tout portage de code tiers.

### 9.3 Features à piquer (avec effort)

Classées par le rapport (synthèse des fiches) :

| Feature à piquer | Source concurrente | Effort | Pourquoi |
|---|---|---|---|
| Traces de rappel exportables JSONL rejouables | STARmem | S | Last retrieval est une vue ; la trace rejouable rend tout A/B possible (§7, §11) |
| Gel du seuil d'injection pour stabilité du préfixe cache | Qvink | S-M | Protège le prompt-cache fournisseur ; déclencheurs explicites seulement |
| Mode rappel déterministe zéro-appel (BM25+graphe, sans LLM/embedding) | STARmem (+ST-BME beam) | M | Résilience modèles locaux/faibles ; converge annexe idée 1 / PPR §10 |
| Allocation par ratios (récent/similaires/aléatoire) + siège aléatoire délibéré | RisuAI HypaV3 (+ReMemory pop-up) | S / S-M | Testable en A/B via Last retrieval ; resurface l'oublié |
| Fading probabiliste sur sièges secondaires seulement | ReMemory | S | Expérimentation bon marché, top-k déterministe inchangé |
| Boutons manuels par message (log/generate/end-scene) adossés à l'API publique | ReMemory | S-M | Geste de première classe sans dépendre de l'extraction auto |
| Affichage du résumé d'événement sous ses messages sources | Qvink | M | Réutilise les liens fenêtre↔messages déjà suivis pour l'auto-sync |
| Prompt Breakdown complet dans Last retrieval (carte, WI, Data Bank, exemples, historique) | CharMemory | M | Valeur diagnostic élevée ; ST expose l'itemization |
| Publication de résumés dérivés (chapitres) en entrées WI éditables | Memory Books | M | Forte auditabilité utilisateur ; Entity-Lore est le précédent interne |
| Trackers Side-Prompt libres fusionnés avec l'annexe idée 6 | Memory Books (+Smart State Ledger) | M-L | À fusionner avec Story State plutôt qu'en parallèle |
| Fermeture de fils + section resolved/re-open | Smart-Memory | M | Greffable sur `open_threads` existants (idées 20/25, §6.5) |
| Continuity Checker one-shot annulable post-réponse | Smart-Memory | M | Le plus autonome ; seulement en opt-in après banc (§6.10) |
| Capture heuristique zéro-appel (« remember this », faits d'identité) | Memory Layers | S-M | Pour modèles très faibles ; converge idée 3 (ancrage par règles) |
| Collection « documents » type Data Bank sur le backend existant | ST natif Data Bank | M | Réutilise Standard/Qdrant ; scopes séparés |
| Fallback verbatim : réinjecter le message source quand un événement matche fort | ST Chat Vectorization | M | Utile pour citations/dialogues exacts que l'extraction perd (rang 17) |
| Intégration MVU via API publique (sans dupliquer le tracker) | MVU Helper | S-M | Positionnement VectTauri lui-même (README l. 99) |
| Seed promotion sans LLM + provenance snippets si couche hiérarchique construite | Summaryception | S (seed) / M (provenance) | Conditionnel à la couche saga (annexe idée 7) |

### 9.4 Features à ne pas copier (avec raison)

| Feature à ne pas copier | Source | Raison |
|---|---|---|
| Tracker d'état temps réel interne (`stat_data`, moteur de règles) | MVU / Smart State Ledger en interne | Contredit le positionnement explicite (« ce n'est pas un tracker d'état ») ; surface de bugs ; les modèles faibles « remplissent » les champs inconnus (garde-fou Smart-Memory lui-même) |
| Hiérarchie de résumés récursive comme remplacement des événements | Summaryception en standalone | XL sans couche saga ; la re-summarisation perd les détails fins (critique communauté citée fiche 6) ; VectTauri garde les événements comme vérité |
| Graphe complet type GraphRAG/DIFFUSION serveur | ST-BME complet / GraphRAG §10 | Le gain Mem0g graphe n'est que ~+2 % (§10) ; le PPR léger JS prime ; pas de serveur en plus |
| Mémoire inter-chats par personnage en fichiers plats comme store principal | CharMemory | L (partage de collections, invalidation, forks) ; export markdown oui (**M**), store principal non — casserait le modèle collection-par-chat |
| Résumé unique glissant comme mémoire | ST Summarize natif | Dégradation par réécriture, hallucination possible (doc officielle) ; VectTauri extrait des événements justement pour l'éviter |
| Rappels probabilistes sur le top-k principal | ReMemory en principal | Le RP a besoin du fait fondateur déterministe ; le probabiliste n'a de sens que sur sièges secondaires (§9.3) |
| Smart Context natif | ST natif | Déclaré non maintenu et déconseillé par la doc officielle |
| Portage de code tiers sans audit de licence | Tous AGPL (VectFox, ST-BME, Smart-Memory, Summaryception, ReMemory, CharMemory) vs Apache-2.0/MIT | Transposer une idée ≠ réutiliser du code ; licences incohérentes déjà relevées (§6.12), fichiers LICENSE à lire avant tout portage |
| Copier les politiques `uncapped` sans borne | Memory Layers | VectTauri a déjà le défaut inverse (01-7 : aucun budget) ; l'uncapped aggraverait le dépassement silencieux |
| Réactiver la pré-recherche spéculative | Annexe idée 31 écartée | Décision du 9 déc. (gain trop faible à l'usage visé) ; ne rouvrir que pour embedder distant lent documenté |

> **Encadré — Verdict de la section 9.** Aucun concurrent lu ne réunit événements structurés + Qdrant dense/sparse serveur + StoryArc + LoreBase sémantique. Les features à piquer sont presque toutes des instruments (traces, breakdown, gel cache) ou des sièges
> secondaires (ratios, pop-up, verbatim) — jamais un changement de substrat. Les deux chantiers lourds (hiérarchie permanente, graphe au rappel) convergent avec les idées 1 et 7 jamais implémentées (§6.5) et les papiers (§10).

## 10. Papiers de recherche applicables

### 10.0 Contrainte et lecture

**Contrainte prioritaire de la note 08 : applicable dans un navigateur/WebView sans serveur supplémentaire.** On distingue donc : (a) algorithme pur JS sur les événements déjà stockés (coût ~0 serveur, latence ms) ; (b) appel LLM supplémentaire via l'API déjà
utilisée par EventBase/Agent Mode (coût tokens, pas d'infrastructure) ; (c) modèle local navigateur via transformers.js/WebGPU (téléchargement, latence/CPU) ; (d) fonctionnalité Qdrant native déjà optionnelle. Les options (c) sont signalées comme coûteuses.

**Avertissement épistémique (note 08, à conserver tel quel) :** aucune source primaire n'évalue ces méthodes **en RP multi-tours avec LLM génératif RP** : tous les gains cités viennent de QA/conversation analytics. Les « gains attendus » sont des transferts
argumentés, pas des mesures VectTauri — d'où la priorité absolue du benchmark maison (§10.2-1).

### 10.1 Tableau de synthèse des 19 fiches

| # | Papier / idée en langage clair | Application concrète dans VectTauri (module, algorithme) | Métrique pour vérifier le gain | Tri |
|---|---|---|---|---|
| 1 | **GraphRAG** (Edge et al., arXiv:2404.16130) : pour les questions « globales », résumer d'abord des communautés du graphe d'entités, puis synthétiser les réponses partielles | StoryArc + Story State + compaction : graphe entités↔événements déjà gratuit (`characters/locations/concepts`), communautés par fil/personnage/lieu, résumés de communautés en passe « sleep » injectables — un Story State hiérarchique, pas un remplacement des événements sources | 30-50 questions « globales/synthèse » écrites à la main sur chat RP réel : complétude jugée avec/sans résumés à budget tokens égal | **Décoratif en complet** ; garder seulement « résumé de communauté par arc » en consolidation (§10.3) |
| 2 | **LightRAG** (Guo et al., arXiv:2410.05779) : double recherche bas niveau (entités→faits) + haut niveau (thèmes→relations), incrémental | Retrieval A1/A2/A3 + Agent Mode : requête haut/bas niveau = deux formulations (cohérent AgentMode) ; vecteurs de fiches Entity-Lore en plus des vecteurs d'événements ; garder la requête brute comme 3ᵉ bras RRF | Recall@k et nDCG@10 par type de question (factuel vs thématique), bras unique vs double niveau à k égal | **Intéressant** (prototyper derrière flag, après banc) |
| 3 | **HippoRAG / HippoRAG 2** (arXiv:2405.14831 ; arXiv:2502.14802) : Personalized PageRank sur graphe événements-entités, diffusion associative à plusieurs sauts | **Strong accept.** Retrieval, post-RRF : nœuds = événements+entités, arêtes = appartenance + cooccurrence + cause→result + liens StoryArc. PPR power iteration ~20-30 itérations, amortissement 0,85, téléportation sur scores RRF/BM25 normalisés (JS pur, <50 ms sur milliers de nœuds). Pondérer les arêtes par IDF d'entité, plafonner la contribution PPR (ex. ≤30 %) | Précision multi-hop/associative avant/après PPR ; vérifier l'absence de régression factuelle (single-hop) — compromis exact de HippoRAG 2 ; latence PPR sur 5 000 événements | **À appliquer** (§10.2-3) |
| 4 | **RAPTOR** (Sarthi et al., arXiv:2401.18059) : arbre de résumés récursifs par clusters d'embeddings | Compaction + Summarizer : clustering simplifié par entité/fil StoryArc (pas GMM/UMAP), résumés de clusters indexés comme nœuds supplémentaires, **jamais** des remplacements des événements | Questions de synthèse intermédiaire (« que s'est-il passé avec la guilde ? ») à tokens injectés égaux, avec/sans nœuds de clusters | **Intéressant conditionnel** : décoratif si duplication StoryArc/Story State ; ne vaut que pour un niveau d'abstraction distinct (par arc) |
| 5 | **Mem0 / Mem0g** (Chhikara et al., arXiv:2504.19413) : extraction puis consolidation ADD/UPDATE/DELETE/NOOP ; graphe optionnel (+~2 % seulement) | EventBase extraction/compaction : décider explicitement UPDATE/DELETE/NOOP quand un nouvel événement contredit/remplace un ancien (même entité, même attribut), journaliser chaque DELETE, privilégier l'invalidation temporelle à la suppression dure. **Ne pas construire un graphe complet pour +2 %** | Taux de contradictions dans les événements injectés ; tokens injectés à rappel constant ; questions « knowledge update » | **À appliquer (borné)** (§10.2-9) |
| 6 | **A-MEM** (Xu et al., arXiv:2502.12110) : notes Zettelkasten qui évoluent et relient leurs voisines | Entity-Lore + StoryArc : quand un événement majeur arrive sur un personnage, mettre à jour sa fiche et ses liens (k voisins déjà calculés, liens typés), en **consolidation différée par lots** seulement | Fraîcheur des fiches : questions « état actuel de X » en fin de longue conversation ; taux d'attributs périmés dans Entity-Lore | **Intéressant borné** (réécriture en consolidation, événement source = vérité terrain) |
| 7 | **MemoryOS** (Kang et al., arXiv:2506.06326) : court/moyen/long terme façon OS, promotion par pages | Ghosting + Summarizer + Core Facts : correspondance presque 1:1 déjà présente ; transfert = **politique de promotion explicite** vers Core Facts (récence + réutilisation + importance = « page ») | Tokens moyens injectés à qualité constante ; rappel des faits anciens très réutilisés | **Décoratif comme cadre** ; utile comme vocabulaire de promotion |
| 8 | **MemGPT/Letta + sleep-time compute** (arXiv:2310.08560 ; arXiv:2504.13171) : gérer le contexte comme mémoire virtuelle ; pré-calculer pendant le temps mort | **Strong accept adapté.** Passe de consolidation différée (idle/fermeture, annulable, par lots, plafonnée et journalisée) : liens StoryArc, fiches Entity-Lore, résumés clusters/communautés, dédup entités, consolidation Mem0. Pré-calculer des **structures**, pas des réponses (RP = questions libres) | Latence perçue/tour inchangée ; qualité synthèse/multi-hop après consolidation vs sans ; coût tokens de consolidation /1 000 messages | **À appliquer** (§10.2-7) |
| 9 | **MemoryBank** (Zhong et al., arXiv:2305.10250) : courbe d'oubli d'Ebbinghaus, renforcement à la réutilisation | Re-rank fraîcheur : `score_temps = exp(-Δt/τ)` modulée par `importance` (τ ∝ importance), **renforcement à l'injection** (demi-vie augmentée quand l'événement est réellement injecté), temps **narratif** (`DateTime`) autant que temps réel | Rappel par ancienneté : précision sur faits >500 messages avant/après ; sensibilité à τ (courbe) | **À appliquer** (§10.2-6) |
| 10 | **Zep / Graphiti** (Rasmussen et al., arXiv:2501.13956) : faits bi-temporels, invalidation sans suppression | **Strong accept (allégée).** Schéma événement + retrieval + Core Facts : `valid_from` (= `DateTime` existant), `valid_to`/`invalidated_by` renseignés par la consolidation Mem0 ; bonus si valide, malus fort si invalidé, **sans jamais supprimer** (« vrai à l'époque X » reste interrogeable) ; sans le moteur Graphiti serveur | Questions « knowledge update » et « temporal reasoning » ; taux de paires contradictoires co-injectées | **À appliquer** (§10.2-5) |
| 11 | **LoCoMo** (Maharana et al., arXiv:2312.17487) : benchmark 5 catégories (single-hop, multi-hop, temporel, open-domain, adversariales) | Évaluation : ne pas lancer LoCoMo tel quel (dialogues analytics ≠ RP) ; importer sa **taxonomie** dans le benchmark RP maison (§10.2-1), juge et prompt figés (LoCoMo critiqué pour juges variables) | Le benchmark lui-même : précision par catégorie + Recall@k des événements « or » | **À appliquer (taxonomie)** |
| 12 | **LongMemEval** (Wu et al., arXiv:2410.10813) : 5 capacités + recettes indexing/retrieval/reading | **Strong accept pour l'indexation.** (1) Expansion de clés par faits/alias à l'extraction (VectTauri fusionne déjà `concepts`→`keywords`) ; (2) expansion de requête sensible au temps (borner par `DateTime`/`valid_*`) ; (3) **abstention** explicite sous seuil (« aucun souvenir pertinent ») plutôt que du bruit | Précision par capacité (les 5) ; taux d'hallucination sur questions adversariales avant/après seuil d'abstention | **À appliquer** (§10.2-8) |
| 13 | **HyDE** (Gao et al., arXiv:2212.10496) : embedder un document hypothétique généré | Retrieval, bras dense : générer **une phrase d'événement hypothétique** via le petit LLM existant, l'embedder, l'ajouter comme bras RRF supplémentaire — jamais en remplacement de la requête brute ; optionnel/désactivable | Recall@10 sur questions « indirectes » du banc maison, bras HyDE on/off à k égal ; latence ajoutée/tour | **Intéressant** (optionnel, après banc) |
| 14 | **SPLADE vs BM25/dense + RRF** (Formal et al. SPLADE ; OpenSearch RRF doc) : sparse appris ; RRF robuste mais ~−3,86 % nDCG vs fusion par scores sur 6 jeux BEIR (chiffres SPLADE secondaires) | **Verdict nuancé.** SPLADE local = modèle BERT-like par événement/requête en WebView : **décoratif pour A1/A2**. Transferts à coût nul : expansion lexicale à l'indexation par le prompt d'extraction ; trancher RRF vs somme pondérée **sur le banc maison**, pas dans la littérature. Qdrant A3 couvre déjà le sparse natif serveur | nDCG@10/Recall@k BM25-seul vs BM25+expansion vs dense-seul vs hybrides, par chemin A1/A2/A3 | **Décoratif (SPLADE local)** ; intéressant (mesure RRF vs pondéré) |
| 15 | **Cross-encoders** (deux-étages recall→rerank ; coût on-device documenté) : juge fin requête+document, coût linéaire en paires | Re-rank final : (a) **juge LLM** sur ~15 candidats (1 appel, infrastructure existante, latence RP acceptable) ; (b) cross-encoder local transformers.js sur ≤20 candidats seulement en expérimental (~secondes CPU et ~1,2 Go mesurés dans la littérature on-device citée pour 0,6 Md/20 cand. — protocole d'auteur, à prototyper) | Précision@k et nDCG avec/sans rerank ; latence p95/tour ; coût tokens/tour | **Intéressant** (a) ; (b) seulement expérimental |
| 16 | **MMR / DPP** (Carbonell & Goldstein 1998) : sélection gloutonne diversité vs pertinence | **Strong accept.** Sélection finale avant injection, tous chemins : MMR JS pur `λ·pertinence − (1−λ)·similarité aux déjà sélectionnés`, O(k·n·d) négligeable à n≤200, λ~0,7 à calibrer ; **protéger les paires cause/result liées StoryArc** ; DPP inutile à cette échelle | Diversité effective (similarité moyenne intra-injectés) et précision par catégorie à budget constant ; questions multi-fil | **À appliquer** (§10.2-4) |
| 17 | **Ragas** (docs métriques) : séparer context recall/precision, faithfulness, answer relevancy | Last retrieval + harnais : l'équivalent manuel de precision/recall existe déjà (injecté/écarté) ; transférer **recall sur faits or** et **faithfulness narrative** (affirmations sur le passé contredites par les injectés), jugés hors ligne sur échantillon, pas par tour | Faithfulness (taux d'affirmations non supportées), context recall@k sur faits or | **À appliquer (avec le banc)** |
| 18 | **Résolution d'entités / alias / coréférence** (Neo4j/HELIX guides) : normalisation + similarité + arbitrage LLM (~1-5 % de cas durs) | **Strong accept, probablement le meilleur retour/coût.** EventBase (entrée) + Entity-Lore : (1) normalisation déterministe (casse, accents, titres en clé secondaire) ; (2) regroupement par similarité d'embedding des fiches + cooccurrence ; (3) arbitrage LLM en consolidation différée (§8 sleep) ; stocker `canonical_id`+alias ; bloquer les fusions inter-types via `sub_tags:title` (« la Reine des Marées » titre ≠ personne) | Nb d'entités canoniques vs mentions ; rappel par nom propre avant/après ; exemples manuels de fusions/séparations vérifiés | **À appliquer** (§10.2-2) |
| 19 | **Taxonomie cognitive** épisodique/sémantique/prospective (CoALA et synthèses ; préprint arXiv:2602.19320 à traiter avec prudence) | Injection, politique par type (changement de pondération/étiquetage, pas d'architecture) : épisodique = retrieval classique ; sémantique = fiches toujours disponibles priorisées sur requêtes génériques ; prospective = `open_threads` avec bonus quand la scène les réactive | Questions « que doit encore X à Y ? » (`open_threads`) et questions d'état général, avant/après politique différenciée | **Intéressant** (seulement si les étiquettes changent une décision mesurée) |

Citations complètes (vérifiées par la note 08 sur arXiv) : GraphRAG https://arxiv.org/abs/2404.16130 · LightRAG https://arxiv.org/abs/2410.05779 · HippoRAG https://arxiv.org/abs/2405.14831 · HippoRAG 2 https://arxiv.org/abs/2502.14802 · RAPTOR
https://arxiv.org/abs/2401.18059 · Mem0 https://arxiv.org/abs/2504.19413 · A-MEM https://arxiv.org/abs/2502.12110 · MemoryOS https://arxiv.org/abs/2506.06326 · MemGPT https://arxiv.org/abs/2310.08560 · Sleep-time https://arxiv.org/abs/2504.13171 · MemoryBank
https://arxiv.org/abs/2305.10250 · Zep https://arxiv.org/abs/2501.13956 · LoCoMo https://arxiv.org/abs/2312.17487 · LongMemEval https://arxiv.org/abs/2410.10813 · HyDE https://arxiv.org/abs/2212.10496 · SPLADE https://github.com/naver/splade · MMR
https://www.cs.cmu.edu/~jgc/publication/The_Use_MMR_Diversity_Based_LTMIR_1998.pdf · Ragas https://docs.ragas.io/en/stable/concepts/metrics/available_metrics/ · Résolution d'entités https://neo4j.com/labs/agent-memory/explanation/resolution-deduplication/

### 10.2 Détail des strong-accept (à appliquer en premier)

**1. Benchmark RP maison par catégories LoCoMo/LongMemEval + métriques Ragas adaptées.** Prérequis : sans lui, rien d'autre n'est vérifiable. VectTauri n'a aujourd'hui aucune mesure de régression retrieval (§7.11). Importer la taxonomie en 5 catégories
(factuel single-hop, multi-hop, temporel, knowledge update, abstention/adversarial) transposée au RP (« pourquoi X fait-il Y maintenant ? » = multi-hop ; « que portait X lors de… » = temporel ; question piège sur fait jamais établi = adversariale). Livrable :
100-200 questions or + Recall@k / précision par catégorie, un juge et un prompt figés. C'est aussi le rang 20 / idée 33 des anciens rapports (§6) — **ne pas le recommander comme neuf sans dire qu'il est déjà spécifié et toujours non fait.** Métrique : le
benchmark lui-même.

**2. Résolution d'entités / canonicalisation.** Le schéma 1.4 distingue déjà `title` en `sub_tags`, mais rien ne canonise : trois formes du même nom = trois fiches et un graphe éclaté (ceci sabote aussi le PPR et LightRAG, qui supposent des nœuds stables).
Algorithme navigateur à trois passes : (1) normalisation déterministe (minuscules, accents, titres honorifiques retirés en clé secondaire) ; (2) regroupement par similarité d'embedding des fiches + cooccurrence ; (3) arbitrage LLM en consolidation différée
pour les paires ambiguës. Stocker `canonical_id` + liste d'alias ; l'expansion d'indexation utilise les alias. Coût : faible (passes 1-2) à moyen (pass 3). Risque : fusions fausses — `sub_tags:title` doit bloquer les fusions inter-types. Métrique : nombre
d'entités canoniques vs mentions ; rappel par nom propre avant/après.

**3. PPR léger post-RRF sur graphe d'événements (HippoRAG 2).** L'application la plus directement transposable. Après le top-k RRF habituel, lancer un PPR (power iteration ~20-30 itérations, amortissement 0,85, téléportation sur les scores RRF/BM25 normalisés
des graines) sur le graphe local (quelques milliers de nœuds : trivial en JS, <50 ms). Les événements à 2 sauts des graines remontent. Gain attendu : questions multi-sauts typiques du RP (« pourquoi X se méfie-t-il de Y ? »). Coût : faible (aucun LLM, aucun
serveur ; graphe maintenu incrémentalement). Risque : diffusion vers des nœuds trop génériques — pondérer les arêtes par IDF d'entité et plafonner la contribution PPR (ex. ≤30 %), sinon régression factuelle documentée dans HippoRAG 1. Métrique : précision
multi-hop avant/après, absence de régression factuelle, latence sur 5 000 événements. **Convergence :** c'est l'annexe idée 1 (PageRank navigateur) et le beam STARmem (§9) — à arbitrer par A/B sur trace, pas par préférence.

**4. MMR avant injection.** Sans diversification, une intrigue dense produit des doublons proches (même scène racontée 3 fois) qui expulsent des fils secondaires. MMR en JS pur sur les candidats déjà embeddés : O(k·n·d), négligeable à n≤200. λ ~0,7 à calibrer.
Risque : expulser le 2ᵉ événement d'une chaîne causale nécessaire — protéger les paires `cause/result` liées par StoryArc. Métrique : diversité effective et précision par catégorie à budget constant. DPP inutile ici (coût/complexité sans bénéfice démontré à
cette échelle). **Distinguer de la variété par type livrée (§7.6) :** ceci est une diversité *sémantique*, pas par étiquette (alternative 7, §7.12).

**5. Validité temporelle allégée (Zep).** VectTauri a `DateTime` mais pas de fin de validité : deux événements contradictoires peuvent être injectés ensemble. Transfert précis : ajouter `valid_from` (= `DateTime` existant), `valid_to`/`invalidated_by` par la
consolidation Mem0. Au retrieval : bonus si `valid_to` absent, malus fort si invalidé — **sans jamais supprimer** (l'historique reste interrogeable pour « à l'époque où… », vital en RP). Pas besoin du moteur Graphiti serveur : 2 champs + 1 filtre de score.
Coût : faible. Risque : invalidations fausses positives — exiger une confiance haute et journaliser. Métrique : questions knowledge update / temporal reasoning ; taux de paires contradictoires co-injectées. **C'est le rang 18 / axe 4 / idée 18 des anciens
rapports (§6) :** les étiquettes livrées sont le readout sans le write-side.

**6. Renforcement/oubli calibré (MemoryBank).** VectTauri pondère déjà la fraîcheur (§7.6), mais en décroissance simple à demi-vie proportionnelle au chat. Transférer : `exp(-Δt/τ)` modulée par `importance`, et **renforcement à l'injection** (chaque événement
réellement injecté augmente sa demi-vie — 2 métadonnées par événement). Attention RP : le temps pertinent est le **temps narratif** (`DateTime` déjà présent) autant que le temps réel de session. Métrique : rappel par ancienneté (>500 messages) avant/après ;
sensibilité à τ.

**7. Consolidation différée type « sleep-time ».** VectTauri n'a pas de serveur, mais il a du temps mort : entre deux réponses, ou à la fermeture de session. Déclenchée idle/avant fermeture, annulable, par lots, plafonnée et journalisée : liens StoryArc,
réécriture Entity-Lore (A-MEM), résumés de communautés/clusters (GraphRAG/RAPTOR réduits), déduplication d'entités, consolidation ADD/UPDATE/DELETE. Pré-calculer des **structures** (fiches, clusters, liens), pas des réponses (les questions RP sont libres ;
l'idée 31 pré-recherche spéculative reste écartée, §6.5). Métrique : latence perçue/tour inchangée ; qualité synthèse/multi-hop après consolidation ; coût tokens de consolidation /1 000 messages. **Recommandation croisée note 05 :** bouton manuel d'abord (idée
22 dédoublonnage-seul), scheduler idle ensuite (fragile en WebView).

**8. Recettes LongMemEval.** (1) *Fact-augmented key expansion* → enrichir `keywords`/texte indexé de formes alternatives (alias résolus §10.2-2, paraphrases courtes, noms dans d'autres langues du RP) à l'extraction — esprit SPLADE sans modèle local ; (2)
*time-aware query expansion* → si la requête contient une référence temporelle, borner le retrieval par `DateTime`/`valid_*` avant le scoring ; (3) *abstention* → quand le meilleur score est sous un seuil, injecter explicitement « aucun souvenir pertinent »
(le LLM doit pouvoir dire « je ne m'en souviens pas »). Coût : faible. Risque : expansion qui dilue la précision — mesurer Recall@k et précision séparément. Métrique : précision par capacité (les 5) ; hallucination sur questions adversariales avant/après
seuil.

**9. Consolidation ADD/UPDATE/DELETE de Mem0 (bornée).** VectTauri fait déjà l'extraction, pas la consolidation adversariale. Décider explicitement UPDATE/DELETE/NOOP face aux mémoires similaires, limité aux contradictions d'attributs de mêmes entités (lieu de
résidence, statut de relation, possession d'objet), en différé, journalisée (Last retrieval rend chaque DELETE visible), en privilégiant l'invalidation temporelle (§10.2-5) à la suppression dure. Métrique : taux de contradictions injectées ; tokens injectés à
rappel constant. **Leçon d'architecture Mem0 :** la variante graphe n'apporte que ~+2 % — ne pas construire un graphe complet pour ce bénéfice seul ; le PPR léger prime. ⚠️ Écart à noter : les pages marketing Mem0 2026 annoncent des scores LoCoMo ~92 % très
supérieurs à ceux du papier 2025 (~67-68 %) ; protocoles/juges différents : **ne retenir que le papier pour décider.**

### 10.3 Intéressant et décoratif (reliquat)

**Intéressant — prototyper après le benchmark, derrière un flag :**

- **Double niveau LightRAG** appliqué à Agent Mode + vecteurs de fiches d'entités (garder la requête brute comme 3ᵉ bras RRF).
- **HyDE léger** : phrase d'événement hypothétique en bras RRF supplémentaire, optionnel (1 appel LLM/tour, à mettre en cache ; n'a de sens que là où le dense domine).
- **Juge LLM de re-rank** sur ~15 candidats ; cross-encoder local seulement en expérimental.
- **Politique épisodique/sémantique/prospective** : pondérations différenciées par type (`open_threads` sous-exploités aujourd'hui).
- **Évolution de fiches A-MEM bornée** : réécriture Entity-Lore en consolidation, événement source toujours vérité terrain.
- **RAPTOR réduit** : nœuds de clusters par arc si un niveau d'abstraction distinct est démontré sur le banc (sinon décoratif).
- **RRF vs somme pondérée** tranché sur le banc maison par chemin A1/A2/A3 (alternative 3, §7.12), pas dans la littérature.

**Décoratif / à éviter en l'état :**

- **GraphRAG complet** avec communautés de Leiden et réponses partielles par communauté : coût LLM/indexation disproportionné pour le RP en continu ; ne garder que « résumé de communauté par arc » dans la consolidation.
- **SPLADE local** : modèle à inférer par événement/requête en WebView — gain BEIR réel mais infrastructure inadaptée ; préférer l'expansion lexicale par LLM à l'extraction.
- **DPP** : remplacé par MMR à cette échelle.
- **MemoryOS comme cadre** : utile comme vocabulaire (politique de promotion vers Core Facts), pas comme réécriture architecturale — VectTauri a déjà ses trois niveaux.
- **Scores marketing 2026 des fournisseurs mémoire** (Mem0 « 92 % LoCoMo », pages commerciales) : protocoles/juges incompatibles avec les papiers 2024-2025 ; les papiers Zep et pages Mem0 2026 sont des documents de fournisseurs (chiffres du résumé uniquement, baselines choisies par l'auteur) — ne pas décider sur cette base.
- **Cross-encoder par défaut / PPR côté client sans banc** : déjà écartés en tête par la note 10 (§7.12) faute de mesure.

**Gaps et limites de la revue (note 08) :**

- Aucune source primaire n'évalue ces méthodes en RP multi-tours : les « gains attendus » sont des transferts argumentés.
- Le coût réel d'un cross-encoder ou d'un modèle SPLADE en WebView Tauri n'est pas mesuré ici (littérature on-device générique seulement) ; à prototyper avant tout engagement.
- Pas de source fiable trouvée sur un « oubli » appris spécifiquement pour la fiction interactive : MemoryBank reste le transfert le plus proche.

> **Encadré — Verdict de la section 10.** Neuf fiches à appliquer, toutes mesurables, presque toutes sans serveur : banc RP, entités canoniques, PPR léger, MMR sémantique, validité temporelle, oubli calibré, consolidation sleep-time, recettes LongMemEval,
> consolidation Mem0 bornée. Le reste est intéressant derrière un flag ou décoratif en l'état. Aucune fiche ne se justifie sans le banc étiqueté — c'est la condition de toutes les autres.

## 11. Features proposées : backlog priorisé

Ce backlog est **distinct de la roadmap** (§12) : il liste la valeur et le coût de chaque feature, indépendamment de l'ordre d'exécution recommandé. Valeur : impact utilisateur estimé (haute/moyenne/faible), Effort : S/M/L/XL (§9.0, §8.4), Risque :
qualité/données/coût, Dépendances : prérequis nommés. Aucune feature ci-dessous n'est un correctif de bug (§4) ni une mesure de coût (§8) — ceux-ci sont dans la roadmap Phases 0-1.

| # | Feature | Valeur | Effort | Risque | Dépendances |
|---|---|---|---|---|---|
| F-A | Banc de rappel RP étiqueté in-UI (Recall Lab) : 100-200 questions or par catégorie, Recall@k/nDCG, attribution par stade (candidats→rerank→cut) | Haute (prérequis de mesure) | M | Faible (instrument) | Infrastructure trace existante ; §10.2-1. Rang 20/idée 33 déjà spécifiés, toujours non faits |
| F-B | Traces de rappel exportables JSONL rejouables | Haute | S | Faible | F-A ; modèle STARmem (§9.2-10) |
| F-C | Budget d'injection inter-blocs (allocateur tokens/caractères, anti lost-in-the-middle) | Haute | M | Moyen (tronquer un bloc utile) | Aucune ; rang 16/axe 1 non faits ; corrige 01-7 côté produit |
| F-D | Schéma 1.5 : validité bi-temporelle stockée (`valid_from/to`, `invalidated_by`) + supersession | Haute | M-L | Moyen (fausses invalidations) | Consolidation Mem0 bornée (§10.2-9) ; migration de schéma (jamais commencée, C5) |
| F-E | Registre de fils/promesses typé avec résolution (statut, `resolves`, re-open) construit avec F-D | Haute | M | Faible (données déjà extraites : `open_threads`) | F-D ; idées 20/25 ; fermeture propre modèle Smart-Memory (§9.2-3) |
| F-F | Verbatim `key_quotes` + résolution fenêtre source (`source_window_start..end`) | Haute | M | Moyen (budget prompt) | Rang 17/axe 3 ; fallback message source (§9.2-4) |
| F-G | Extraction consciente de la mémoire (top voisins dans le prompt d'extraction) | Haute | M | Moyen (casser le parallélisme 8 fenêtres) | Idée 5 ; sans appel supplémentaire |
| F-H | Story State en patches delta (ADD/EDIT/REMOVE par item) + alimentation structurée (R5 est le préalable coût) | Moyenne-Haute | M | Moyen (conflits d'édition) | Idée 17 ; `story-state.js:14-15` « NEW full note » actuel |
| F-I | Trackers par sujet paresseux / Side Prompts libres fusionnés (ne pas dupliquer Story State) | Moyenne-Haute | M-L | Moyen (UI de création, prompts libres) | Idée 6 ; Memory Books Side Prompts (§9.2-7) ; garde-fous State Ledger (§9.4) |
| F-J | Hiérarchie scène→arc→saga (nœuds dérivés jamais substitués aux feuilles) + publication WI éditable des résumés dérivés | Moyenne | L | Moyen (dérive de résumé) | Idée 7/rang 21 ; modèle Memory Books/Summaryception (§9) ; seed sans LLM (§9.2-6) |
| F-K | Canon synthétisé depuis arcs résolus + faits long-terme | Moyenne | M | Moyen | F-E/F-J ; modèle Smart-Memory (§9.2-3) |
| F-L | Perspectives & Secrets épistémiques (`knows/suspects/believes/unaware/hiding`, `[secondhand]`, injection par locuteur) | Moyenne | M-L | Élevé (erreurs d'attribution) | Axe 5 première marche livrée (présence) ; champ schéma nouveau ; modèle ST-BME/Smart (§9.2-2/3) |
| F-M | Mémoire inter-chats par personnage (long-terme + arcs épinglés entre chats) | Moyenne | L | Élevé (partage, invalidation, forks, read-only) | Modèles CharMemory/Smart/Memory Layers (§9) ; décision collection-par-chat actuelle à rouvrir |
| F-N | Export markdown par personnage (inter-chats lisible, git-friendly) sans changer le store | Moyenne | M | Faible | Sous-ensemble de F-M ; modèle CharMemory (§9.2-8) |
| F-O | Prompt Breakdown complet dans Last retrieval (carte, WI, Data Bank, exemples, historique) | Moyenne-Haute | M | Faible | Itemization ST exposée ; modèle CharMemory |
| F-P | Détecteur de casse du cache de prompt par hachage **par bloc** | Moyenne | S-M | Faible | Idée 30 corrigée par le vérificateur (l'intercepteur ne voit pas les blocs `setExtensionPrompt`) ; `cached_tokens` déjà lu |
| F-Q | Gel du seuil d'injection (déclencheurs explicites) pour stabilité du préfixe cache | Moyenne | S-M | Faible | Modèle Qvink (§9.2-5) ; se combine avec F-P |
| F-R | Affichage du résumé d'événement sous ses messages sources + édition au message | Moyenne | M (affichage) | Faible | Liens fenêtre↔messages existants ; modèle Qvink |
| F-S | Boutons manuels par message (log/generate/end-scene) via API publique | Moyenne | S-M | Faible | Modèle ReMemory (§9.2-9) |
| F-T | Sièges pop-up probabilistes + fading, **secondaires seulement** | Faible-Moyenne | S | Moyen (si appliqué au top-k principal : à ne pas faire, §9.4) | Modèles ReMemory/RisuAI ratios (§9) ; mesurable via Last retrieval |
| F-U | Allocation par ratios récent/similaires/aléatoire | Faible-Moyenne | S-M | Faible | Modèle RisuAI HypaV3 (§9.2-12) |
| F-V | Collection « documents » type Data Bank (livres, web, transcripts) sur backend existant | Moyenne | M | Faible (scope séparé) | Backend Standard/Qdrant ; modèle ST natif (§9.2-4) |
| F-W | Capture heuristique zéro-appel (« remember this », faits d'identité) | Moyenne | S-M | Moyen (faux positifs) | Modèle Memory Layers (§9.2-13) ; converge idée 3 |
| F-X | File de maintenance dédoublonnage-seul manuelle d'abord, puis consolidation sleep-time | Moyenne | M | Moyen (WebView idle fragile) | Idée 22 ; §10.2-7 ; bouton explicite avant scheduler |
| F-Y | Audit d'extraction (oubliés + non-supportés) avec juge calibré fusionné | Moyenne | M | Moyen (juge = bruit sans garde-fou) | Idées 23/34 + 35 réduite ; `source_message_hashes` existant |
| F-Z | Essai de modèle d'embedding sur son propre chat (collection temporaire + comparateur) | Moyenne | M | Faible | F-A (banc) ; idée 36 |
| F-AA | Contrôle de continuité post-réponse + moniteur de dérive, opt-in strict seulement | Faible-Moyenne | M | Moyen (1 appel/réponse) | F-A d'abord ; idées 24/26 ; modèle Continuity Checker (§9.2-3) |
| F-AB | Backend hybride embarqué sans Qdrant (WebView puis natif) | Moyenne (stratégique) | XL | Élevé | Axe 8/H3 ; aucun `/api/vector-hybrid` aujourd'hui ; chantier hôte TauriTavern |
| F-AC | Integration MVU : exposer un lecteur d'événements API, lire `stat_data` comme faits épinglés potentiels | Moyenne | S-M | Faible | Positionnement README l. 99 (§9.2-11) ; **ne pas** implémenter le tracker en interne |

**Features explicitement écartées ou à ne pas rouvrir sans preuve nouvelle** (détail §9.4 et §6.10) : pré-recherche spéculative (idée 31), extraction bufferisée par scène (37, preuve invalide), garde-fou juge isolé (35 sans consommateur), HyDE isolé (13,
seulement en champ du planner), PageRank isolé (1, seulement comme PPR mesuré §10.2-3), tracker d'état interne, GraphRAG complet, SPLADE local, DPP, Smart Context natif.

## 12. Roadmap priorisée

Chaque item donne : **pourquoi maintenant** et **comment vérifier que c'est gagné**. Les phases sont ordonnées par dépendance, pas seulement par valeur : on ne calibre pas (§12 Phase 2) ce qu'on ne mesure pas (§12 Phase 1, ledger), et on ne mesure pas la
pertinence sans banc (§12 Phase 2 socle).

### Phase 0 — Correctifs bugs (sémantique des scores, données, sécurité minimale)

| Item | Pourquoi maintenant | Vérification du gain |
|---|---|---|
| 0.1 Corriger l'échelle du rerank natif (01-1) : `rrfScoreScale≈3` ou lookup cosinus parallèle plugin ; aligner les défauts de champs manquants (01-10) | Actif par défaut (`eventbase_native_rerank: true`) ; les poids affichés mentent aujourd'hui | Mode comparaison JS-vs-natif : Spearman >0,95 sur corpus fixe ; test unitaire d'équivalence de forme de requête |
| 0.2 Restaurer la vraie TF BM25 client (01-2) : `dedupe:false` dans `indexDocuments` | A1 est le défaut EventBase Standard ; la saturation est inopérante | Tests bm25 avec TF réelle >1 ; banc (Phase 2) avant/après |
| 0.3 Brancher `rerankWeights` coercés dans le scoring JS Standard sans plugin (01-5) | Le boost ancre pèse ~2,2× trop et `debug.weights` est faux dans le cas dégradé | Test : cas Standard scores backend à 0, poids rapportés = poids appliqués |
| 0.4 `resetBackendHealth()` sur changement host/port/URL Qdrant (M1) + clé de sentinel avec URL | Split-brain silencieux = divergence de collections entre deux serveurs | Test settings-panel : changement d'URL ré-initialise registre + transport |
| 0.5 Distinguer unreachable/absent sur 5xx dans la discovery (M8) ; ne pas élaguer sur erreur transitoire | Un 500 peut désinscrire et purger une collection vivante | Test probe 500 → collection conservée ; 404 réel → élagage inchangé |
| 0.6 Import overwrite atomique ou restaurable (M4) ; avertissement export >50 000 (M5) | Perte de données sans restauration ni avertissement | Test import interrompu mi-lot → collection d'origine intacte ou partiel purgé proprement |
| 0.7 Modèle d'embedding : filtrer `embeddingModel` à la requête Qdrant/Standard (M3), forêt de bordure dimension différente rendue visible | Vecteurs périmés à dimension égale = mémoire absurde injectée en silence | Test A→B même dimension → rerank refusé/ré-embedding forcé ; LoreBase déjà correct sert de référence |
| 0.8 Vendorer jieba classique comme le mode TW (S1) ; migrer/drainer `embedding_custom/electronhub` (S4) | Seul vecteur distant ; clés legacy en clair prioritaires | Grep : plus d'import CDN branche mutable ; migration testée sur settings hérité |
| 0.9 Aligner les patterns déjà présents : timeout fetchs collections (R6), `escapeHtmlAttribute` (R7), sweep diagnostics non destructif (R8), confirmations `/vf-*` (S14), dumps `warn`→`trace` (S13), borne sortie PNG (S11), `madeForNewChat` reset (M6), `saveSettingsDebounced` registre global (M7, TTL cache négatif R4) | Lot de durcissements à faible coût, patterns existants | Tests ciblés existants verts + nouveaux cas bornés ; `npm test` vert inchangé |
| 0.10 Gates Q2 : CI avec checkout ST ou échec explicite si SKIP (host-imports, profile-signal) ; seuils de couverture planchers (Q6) ; bug probe `validateLLMConfig` coercion string (§5.5) | Un `npm test` vert ne prouve pas les gates hôte ; le crash TypeError est reproduit | CI rouge si SKIP ; probe 3/3 verte après coercion `String(value ?? '')`/`textOf` |
| 0.11 Vérifier avant tout fix hérité : `git fetch vectfox` + comptage `HEAD..vectfox/Dev` (§6.11) | Risque de réimplémenter un fix amont déjà porté ou de manquer une vague sécurité/shim | Ledger de vague mis à jour ; aucun fix local doublant un commit amont |

### Phase 1 — Coûts LLM déterministes (§8, R1-R13)

Wave 1 (immédiat, faible effort, risque nul/faible) :

| Item | Pourquoi maintenant | Vérification du gain |
|---|---|---|
| 1.1 R4 ledger interne (sans enforcement) + journaliser `cached_tokens` extraction + corriger l'imputation StoryState + rapporter les embeddings | Prérequis : aujourd'hui tout est modèle, rien n'est mesuré (§8.6) | Compteurs par feature visibles en session ; taux de cache extraction connu avant de prioriser R3 en $ |
| 1.2 R1 réutilisation pick LoreBase au swipe/regenerate | ROI maximal, effort S, clé déjà éprouvée côté EventBase | Compteur hits/miss ; appels pick /100 générations en baisse du taux de swipe mesuré |
| 1.3 R13 plafonds `maxTokens` proportionnels conditionnés à l'effort envoyé (plancher 2 000) | Coupe-circuit des échecs thinking × retries (33 k → 3-6 k) | Compteurs R4 : tronquatures détectées sans perte de fonction ; JSON illisibles inchangés |
| 1.4 R11 budget total de tentatives d'insert (compteur partagé, ex. 6) + hedge adaptatif sur p95 mesuré + dédup exacte intra-batch | Borne le pire cas B4/M11 en incident fournisseur | Nombre de requêtes/batch en panne simulée borné ; p95 d'insert journalisé |
| 1.5 R9 (partie extraction/clés) mémoïsation par hash (modèle+template+extrait) | Read-again/reprises à l'identique = 100 % évitable, risque nul à clé exacte | Test read-again inchangé → 0 appel ; changement de modèle → jamais servi depuis le cache |

Wave 2 (gates shadow puis enforcement — le cœur du gain) :

| Item | Pourquoi maintenant | Vérification du gain |
|---|---|---|
| 1.6 R2 détecteur passé/scène (routeur+planner), shadow ≥1 semaine puis enforcement si faux-scene <2 % | −60 à −85 % routeur, −30 à −50 % planner estimés ; dégradation douce déjà prévue | Taux d'accord gate↔LLM sur `debug.storyArc` ; appels/tour réels via R4 |
| 1.7 R5 StoryState par types d'état + feed structuré (cap ~6 000 car.) | −50 à −70 % d'appels, −40 à −60 % de tokens/appel estimés ; note injectée à chaque tour | Retard de note max observé ≤ plafond dur (ex. 10 fenêtres) ; types toujours-inclusifs jamais manqués sur fixture |
| 1.8 R6 gate liens cosinus+noms (shadow : taux de faux-zéro-liens <1-2 %) | Passe mesurée 1 810 tok/événement ; « no links » est la réponse fréquente | `linkedCount/decidedCount` avant/après ; tokens de passe (1 437 évts : ~2,6 M → ~1,1-1,4 M modèle) |
| 1.9 R7 pré-filtrage LoreBase ≤100 entrées + early-exit décisif (shadow via tester, perte hors-pool <1 %) | À 80-100 entrées : −60 à −70 % Jev, −80 % High non-caché estimés ; TOC = poste n°1 en lecture | Picks `yes>0,25`/Luna hors pool mesurés ; à <30 entrées comportement inchangé (test) |
| 1.10 R3 fenêtres adaptatives par budget tokens (variante A), repli auto fenêtres de 2 si sortie coupée | Plus gros gisement : −60 à −75 % d'appels, −210 à −260 k tok/100 tours (modèle) ; **après** mesure R4 du cache fournisseur (si >80 % du fixe déjà caché, l'enjeu $ chute mais l'enjeu appels/latence demeure) | Événements/message et distribution d'importance avant/après sur fixtures ; taux de `[]` par taille de fenêtre ; `cached_tokens` extraction |

Wave 3 (spéculatif/conditionnel) :

| Item | Pourquoi maintenant | Vérification du gain |
|---|---|---|
| 1.11 R8 early-exit planner « pre-search suffisant » + compaction des tours | Dépend des scores pre-search réels (shadow d'abord) | Sièges planner ajoutés perdus <5 % à score significatif ; tokens/appel |
| 1.12 R10 routing smallest-model par features mesurables, prix lus (`readOpenRouterModelPrice`) | Gain $ seulement, 0 token ; dépend des prix réels | $/poste via R4 + prix lus ; taux de JSON illisibles par palier inchangé |
| 1.13 R12 gate zéro-événement extraction **seulement si** shadow ≥99 % de précision sur `[]` | Risque le plus élevé (perte permanente) ; gain incrémental après R3 plutôt −10 à −25 % | Faux-zéro mesuré avant tout enforcement ; fenêtre courte + signaux nuls seulement |
| 1.14 R9 (parties clés/planner/routeur) + rate-limit génération par défaut non nul (B11) | Complète la mémoïsation ; borne la concurrence caller-dépendante → 429 | Doublons exacts évités comptés ; 429 fournisseur en charge simulée |

Métriques de garde-fou communes (§8.4) : appels et tokens par feature/tour (R4), part `cached_tokens` par poste, taux de `[]` d'extraction, taux d'accord gate↔LLM (R2/R6/R12), sièges ajoutés perdus (R8), picks hors-pool (R7), retard de la note StoryState (R5),
couverture de liens (R6). Mode zéro-LLM dégradé (§8.5) : interrupteur de résilience composant les fallbacks existants, jamais le défaut.

### Phase 2 — Algorithmes / retrieval (§7, alternatives 1-12 ; §10 strong-accept mesurables)

| Item | Pourquoi maintenant | Vérification du gain |
|---|---|---|
| 2.1 Socle : banc étiqueté 30-50 requêtes/chat (puis 100-200, §10.2-1) + traces JSONL (F-B) | Sans lui, tous les réglages (0,55/0,20/0,15/0,10, k, δ, anchor, demi-vie) sont non falsifiables | Recall@10/nDCG@10/MRR publiés par voie A1/A2/A3 et par catégorie |
| 2.2 Alternative 1 (§7.12) : tokenisation requête unifiée sur `tokenize()` A1/A2 | P0 sémantique : mismatch CJK-jieba/tiny et FR silencieux | Égalité tokens requête/index par mode/langue sur golden sets ; banc |
| 2.3 Alternative 3 : A/B RRF k∈{2,10,60} × voies, prefetch fixe (clôt H0.3/rang 15) | Divergence builtin/plugin jamais tranchée par mesure | Recall/nDCG publiés ; constante retenue documentée des deux côtés |
| 2.4 Alternative 4 : IDF standard + corpus-IDF incrémental (ou avertissement + signal 01-4 en attendant) | δ-plancher écrase les termes fréquents ; rebuild ~674 ms/session | IDF monotone testé ; temps de build corpus-stats ; banc |
| 2.5 Alternative 6 : ablation leave-one-out des poids rerank + importance en quantile | Détecte poids morts et double comptage persist/importance | Grille publiée ; poids morts retirés ou justifiés |
| 2.6 Alternative 7 + §10.2-4 : MMR sémantique (TF-IDF events, λ~0,7, protection cause/result) en complément de la variété par type | Diversité réelle quand le Jaccard laisse passer les quasi-doublons | nDCG + taux de doublons top10 sur paires plantées ; diversité intra-injectés |
| 2.7 Alternatives 5/8/9 : BM25F léger par champ, alias au sparse seul, pliage diacritique double-token | Qualité requêtes nom/propriété, surnoms, FR accentué — à coût croissant mais borné | Bancs stratifiés (nom/propriété, alias, noms accentués) |
| 2.8 Alternative 10 : cap pièces adaptatif au temps restant + sparse texte entier A3 | Milieu des longs messages aveugle aujourd'hui | Banc longs messages, fait saillant en milieu |
| 2.9 Cibles archives/récence (01-3 compteur+cache, 01-6 frame) et budget injection F-C | Mémoire incomplète visible ; dépassement silencieux côté hôte | Toast/compteur archives ; budget inter-blocs respecté sur fixture longue |
| 2.10 Alternative 11 (dédup sémantique bornée → lien `supersedes`) seulement avec F-D | Risque de fausse fusion sans mesure | Corpus de doublons inter-fenêtres plantés ; précision/rappel de fusion |
| 2.11 Alternative 12 (sparse appris/bge-m3) : **pas avant** latence WebView mesurée + banc | XL, migration complète, gain incertain <10k events | Latence mesurée cible d'abord ; **non vérifié** dans le repo aujourd'hui |

### Phase 3 — Features / papiers (§10, §11)

Ordre à l'intérieur de la phase (dépendances d'abord) :

1. **Entités canoniques** (§10.2-2, F-A/F-B comme instrument) : normalisation → similarité → arbitrage sleep-time ; `canonical_id`+alias. *Vérification :* entités canoniques vs mentions ; rappel par nom propre.
2. **Validité temporelle + registre de fils** (§10.2-5, F-D+F-E) : `valid_from/to/invalidated_by`, invalidation sans suppression. *Vérification :* paires contradictoires co-injectées → 0 sur fixture ; questions knowledge-update/temporelles.
3. **Consolidation différée sleep-time** (§10.2-7) : manuel d'abord (F-X), puis idle borné/journalisé. *Vérification :* latence/tour inchangée ; qualité synthèse/multi-hop après vs sans ; coût/1 000 messages via R4.
4. **Recettes LongMemEval** (§10.2-8) : expansion alias à l'indexation, expansion temporelle de requête, abstention explicite. *Vérification :* précision par capacité ; hallucination adversariale.
5. **PPR léger post-RRF** (§10.2-3) derrière flag, contribution plafonnée ≤30 %. *Vérification :* multi-hop ↑, factuel non régressé, latence <50 ms à 5 000 evts.
6. **Renforcement MemoryBank** (§10.2-6) : demi-vie ∝ importance + renforcement à l'injection. *Vérification :* rappel >500 messages ; courbe de sensibilité τ.
7. **Consolidation Mem0 bornée** (§10.2-9) dans la passe sleep-time. *Vérification :* contradictions injectées ; tokens à rappel constant.
8. **Features §11 par valeur décroissante mesurable** : F-C budget (déjà Phase 2.9), F-G extraction consciente, F-F verbatim, F-H patches delta, F-O prompt breakdown, F-P/Q cache, F-R/S/Qvink UX, F-V documents, F-W heuristique zéro-appel, F-N export markdown, puis seulement en opt-in strict : F-AA continuité/dérive, F-I trackers libres, F-L perspectives, F-M inter-chats, F-J/K hiérarchie/canon, F-AB backend embarqué (XL, décision d'hôte).

**Rituel de fork permanent (toutes phases, §6.11) :** `git fetch` + comptage `HEAD..vectfox/Dev` à cadence fixe ; vague dès qu'un fix touche shim/schéma/sécurité ; checklist de parité Similharity (4.0.5) séparée des features ; ledger README à jour à chaque
vague ; avant chaque fix hérité, vérifier que l'amont ne l'a pas déjà fixé.

> **Encadré — Verdict de la section 12.** Phase 0 répare ce que les scores prétendent être. Phase 1 rend le coût mesurable puis le divise par déterministe. Phase 2 installe le banc puis calibre. Phase 3 ajoute ce que les concurrents et les papiers ont déjà
> validé — dans cet ordre, et pas dans l'ordre inverse.

## 13. Limites de l'audit : ce qui n'a pas été vérifié

Ce rapport ne prétend pas à une exhaustivité d'exécution. Chaque limite ci-dessous est écrite telle quelle, avec son effet sur les conclusions.

### 13.1 Aucune exécution réelle dans TauriTavern ni dans SillyTavern

- **Aucun checkout SillyTavern/TauriTavern dans l'environnement d'audit.** Conséquences directes, déjà nommées : `check:host-imports` et `check:profile-request-signal` en SKIP exit 0 (§5, Q2) ; comportement réel de `toastr` (S8 suspect) ; chiffrement au repos du store d'extension TauriTavern (S2) ; honorement de `maxRedirections: 0` / `redirect:'error'` par `__TAURITAVERN__.http.fetch` (point 5 PARTIEL, §6.1) ; présence effective des trois formes de détection (R3) ; tolérance de l'émetteur d'événements ST aux noms absents (R2) ; CSP/`connect-src`, forme du chat au swipe.
- **E2E Playwright non exécutable ici** (§5.2) : pas de navigateur installé, pas de ST joignable, mode `headed`, login/chat manuel requis, tests s'auto-sautant si Qdrant/plugin indisponibles. Le seul fait vérifié est la liste des 17 tests. Même « vert », l'E2E ne prouverait presque rien sur Qdrant (`skipIfQdrantUnavailable()`).
- **Aucune charge-mémoire réelle** : pas de chat RP long exécuté bout-en-bout, pas de Qdrant réel, pas de fournisseur LLM/embeddings réel. Les tests unitaires remplacent le réseau (§5.6) ; le round-trip provider n'existe qu'en E2E non exécuté.

### 13.2 Sources des notes 01, 02, 03, 10 : transcriptions condensées

- Les notes 01, 02, 03 et 10 ont été transcrites par le coordinateur à partir de résumés d'agents explore en lecture seule (01/02 condensés fidèlement). Elles sont traitées comme source valide. Le rapport ne prétend pas qu'elles sont exhaustives au mot près : un finding présent dans le code mais absent du résumé transcript ne peut pas apparaître ici, et une preuve `fichier:ligne` héritée de la transcription n'a pas été re-vérifiée ligne à ligne par le rédacteur pour chaque finding (les recoupements entre agents — §14.2 — et les gates exécutés §5 sont les vérifications croisées disponibles).
- Les notes 04, 05, 06, 07, 08, 09 sont des audits directs (04 : lecture seule + gates ; 06 : exécutions réelles ; 09 : lecture du code + modèles chiffrés explicites).

### 13.3 Chiffres de coûts : modèles, pas mesures

- Aucune télémétrie d'usage dans le repo (§8.6) : les économies R1-R13 et les alternatives §7.12 sont des modèles (formules du code × hypothèses explicites §8.2), à recalibrer avec le ledger R4 sur chats réels.
- Le gain $ dépend du prompt-cache fournisseur (non mesuré pour extraction/planner ; fixture LoreBase ~67 % cachés seulement) et des prix/abonnements.
- Les gains des papiers (§10) viennent de QA/conversation analytics, jamais de RP multi-tours : transferts argumentés, pas des mesures VectTauri.
- Les chiffres de la passe de liens (1 810/320 tok/événement) sont les seuls mesurés dans le code ; les chiffres concurrents (benchmarks auteur, compressions annoncées, stars) sont datés/variables et non repris comme faits (§9).

### 13.4 Provenance et licences : vérifiable partiellement

- La provenance a→b→c (§6.12) repose sur les refs locales fetchées (`upstream/*`, `vectfox/*`) et `git remote -v` vérifié. L'état GitHub au-delà du 18 nov. 2026 pour (b) et au-delà du dernier fetch pour `vectfox/Dev` : **non vérifié** (aucun `fetch` réseau pendant cette mission).
- Licences applicables par dépôt : affichages incohérents (AGPL-3.0/GPLv3/MIT), fichiers LICENSE non lus en détail — **non tranché**.
- Sort exact des features (b) backup-model/indonésien/Search Debug : grep négatif seulement.
- Lien issue lunarcade #2 ↔ correctifs H0 : plausible, **non vérifié**.
- Diff exhaustif fichier par fichier amont 4.1.27 vs ce dépôt : non effectué (écarts fondés sur README amont/local + `git log` local).

### 13.5 Angles morts hérités non couverts par ce rapport non plus

Repris de §6.9, pour mémoire des limites : sécurité d'injection de prompt via chats/lorebooks (surface nommée en S13/S15 partiellement, jamais auditée en profondeur) ; supply chain des vendors (force-graph, jieba WASM vendorisé TW, tiny-segmenter) hors S1 pour
le CDN classique ; multi-instance/multi-appareils ; accessibilité/lecteurs d'écran/tactile au-delà des tests existants ; qualité CJK par langue (rappel jamais mesuré) ; cycle export→suppression→import dans l'hôte réel ; obligations de redistribution AGPL du
fork. Le modèle de menace S6/S7 suppose des extensions tierces déjà installées dans la même page ; dans ce modèle, SillyTavern elle-même ne fournit aucune isolation JS — les sévérités sont relatives à ce contexte.

> **Encadré — Verdict de la section 13.** Ce qui est prouvé : le code lu, les 4 733 tests exécutés, les gates exécutés. Ce qui ne l'est pas : tout comportement d'hôte réel, tout coût réel, toute qualité de rappel réelle. La roadmap est écrite pour convertir
> ces « non vérifiés » en mesures, dans cet ordre : ledger (Phase 1), banc (Phase 2), hôte réel (Phase 0.10).

## 14. Annexes

### 14.1 Annexe A — Inventaire des appels LLM et embeddings (25 sites, note 02)

Constat central de la note 02 : un seul transport chat `postChatCompletion` (`llm-provider-call.js:370` manuel + branche profil ST `:498-500`) ; Jev = route decisions séparée ; embeddings = plugin Similharity ou shim WebView builtin. Chaque site ci-dessous
renvoie au détail §8.1 pour le prompt/sortie/tailles.

| # | Site (file:ligne clef) | Déclencheur / fréquence | Prompt / sortie | Timeout / retry / queue / signal / cache | Échec / annulation |
|---|---|---|---|---|---|
| 0 | Transport `postChatCompletion` llm-provider-call.js:265-310 | Tous appels chat | messages, maxTokens, temperature optionnelle, reasoning_effort (`resolveModelParameterStyle` :201-217) | Signal = timeout + appelant via `ownRequestSignal` llm-call-report.js:83-93 ; aucun retry interne ; `throwIfAborted` avant envoi :289 | Types auth/model_config/connection/http/upstream_error/empty/parse :59-74 ; réponse vide budget reasoning épuisé → model_config fatal anti-burn :589-610 ; réponse coupée retournée avec cutReason :530-543 |
| 1 | Extraction EventBase eventbase-extractor.js:185-207,388-464 | 1/fenêtre ; fenêtre défaut 2 msgs overlap 0 index.js:295-296 ; autosync 1 tour=2 msgs eventbase-workflow.js:70-73 | Template mesuré 13 968 car. (~3 492 tok) avant excerpt + excerpt 2 msgs + reasoning cap 600 car/msg extractor:51,399-419 ; sortie cap 2048 index.js:293, max 3 events/fenêtre :342 | Timeout 60 s index.js:294 ; queue extractionCallQueue extractor:295-301 ; concurrence fenêtres 3 défaut/8 max workflow:293,604-656 ; resend 5 s/10 s = jusqu'à 3 envois/fenêtre en échec :50-56,1038-1065 ; cache window record/hash | Fatal auth/config/connection arrête le run extractor:88-102 ; autres = fenêtre unfinished, resend borné workflow:819-824,1041-1043. Stop manuel : appel déjà parti non annulé `extract(null)` :651-656,663-665 |
| 2 | Insert events→embeddings eventbase-store.js:430-508 → vector-api.js:452-579 | Après chaque batch extraction (workflow:987-1004) | 1 texte/event ; events filtrés importance>=3 APRÈS LLM workflow:698-701 | Distant batches ≤50/POST vector-api:466-476 ; local GPU 1 item/POST séquentiel ; triple retry : workflow×3 (workflow:761-807) × `retry()`×4 (vector-api:355-390, constants.js:120-134) × hedge 1+3 (vector-api:487-521) ; queue embedding :103-118,553-556 ; pas de cache insert | Insert « finish after run end » payé même si la réponse part sans mémoire workflow:180-187,755-759 |
| 3 | StoryState update story-state.js:293-305,366-444 | Hook fin run autosync, tous les updateEvery=3 fenêtres :627-647 ; 1×/run ingestion workflow:530-534 ; + manuel | Note ≤2000 car. + frais capés 30 msgs/1200 car/msg/14 000 car total :58-60,333-344 → ~4-5 k tok in ; sortie 1000 tok :46-49 | Timeout eventbase 60 s :300 ; ni queue, ni signal, ni retry ; dédup `_inFlight` :346,369 | Illisible/tronquée → ancienne note gardée, coût perdu :412-420 ; échec laisse pendingWindows ≥ seuil → retenté run suivant :637-642. Feature déclarée `eventBase` (comptabilité fausse) :295 |
| 4 | StoryState rebuild story-state.js:507-586 | Manuel ou auto post-ingestion si aucune note :663-679, workflow:1221-1225 | Chunks séquentiels mêmes caps ; note intermédiaire ré-envoyée/chunk | Séquentiel, pas signal/queue/retry ; nb appels estimé avant :483-494 | All-or-nothing : échec chunk k = tous appels précédents perdus :549-564 |
| 5 | Planner AgentMode agentic-retrieval.js:277-398,855-921 | 1/réponse si Agent on + Qdrant + StoryArc off :93-106 ; parallèle pre-search :195-198 | Système 6 826 car. + depth défaut 3 tours ×3500 car cap :932,938-951 → ~2-4,5 k tok in ; sortie cap 2000 constants.js:92 | Timeout planner 30 s :76, index.js:441 ; queue urgente+step :327-352 ; pas retry ; `response_format json_object` non forwardé par proxy ST :890-895 | Échec → pre-search seule :358-366. Aucun circuit-breaker : repayé chaque réponse. Vérif collections APRÈS appel :400-405 |
| 6 | Fanout requêtes planner agentic-retrieval.js:428-491 | ≤6 queries validées × collections live :391-398,971-986 | ~10-25 tok/query | 1 embedding/query (retry 1×) + 1 search/collection/query, deadline 10 s constants.js:77 | Query en échec perdue, autres continuent :471-473 ; 0 valide = coût planner perdu |
| 7 | Router StoryArc story-arc-retrieval.js via agentic-retrieval.js:580-609 | 1/réponse si StoryArc+Qdrant et keywordQuery non vide :586 ; `scene`=tour ordinaire | Système 1450 car. (~360 tok) story-arc-core.js:172-181 + 2 tours récents lus à 3500 car/tour ≈0,5-2 k tok ; sortie cap 9000 constants.js:101 | Timeout planner 30 s via `_askStoryLlm` :524-566 ; queue urgente/step, pas retry | Échec/shape inconnue → pre-search :607-609. Appelé même tours ordinaires prévisibles (garde = message vide seul) |
| 8 | Lectures recette StoryArc spéculatives story-arc-retrieval.js:293-370 | Démarrées en parallèle du router, AVANT sa réponse agentic:123-127 | Pool query keywordQuery\|\|searchText pièces ≤4 ; pool 200 :130 | Listing limit 50000 :41 + embeddings/search pièce, timeout 10 s :109-135 ; listing caché session :174-216 | Router échec/inconnu : lectures payées jetées (hors listing caché). Merges entités : pool retardé + embeddings différents :331-338 |
| 9 | Thread pick StoryArc agentic-retrieval.js:647-665 | Shapes chain/why/bigger_plot + links utilisables story-arc-retrieval.js:347 | Système 517 car. + liste TOUS threads sans cap story-arc-core.js:219-267 (croît avec histoire) ; cap 9000, timeout 30 s | Queue urgente/step, pas retry | Échec → recette sans pick, coût perdu :662-694 |
| 10 | Block cut StoryArc agentic-retrieval.js:679-695 | Si bloc > lignes gardées (10-40) et pas tour ordinaire story-arc-retrieval.js:270-275 | Système ~767 car. + 40-100 seats (~260 tok/ligne revendiqué story-arc-core.js:114-125) → ~3-15 k tok | Timeout 30 s, cap 9000, pas retry | Échec → coupe règle fixe. Tour ordinaire = coupe règle, 0 LLM après router :136-145 |
| 11 | Links StoryArc story-arc-links.js:82-114,175-286 | (a) manuelle ; (b) auto post-ingestion si passe préalable et ≤50 nouveaux events :69-71,464-512 ; (c) read-again :534-576 | Batch 5 events/appel links-core:57-63 ; candidats 10 proches+3 récents :52-55 ; mesuré 1810 tok in/320 out par event :74-76 → ~9 k in/1,6 k out par batch | Timeout 180 s :65 ; cap 9000 ; retry ×2 sans backoff `_tryTwice` :140-152, fallback par-event ×2 :247-258 → pire cas ~12 appels/5 events ; parallélisme batches 3/8 :72-73,282 ; queue signal attente seulement | Sans candidat = 0 appel stocké `[]` :83,221-228 ; échec = undecided ; 10 échecs consécutifs arrêtent :67-68,185-206. Signal non passé à appel en vol :84-92,102-112 |
| 12 | LoreBase pick High Accuracy lorebase-reply-core.js:295-323 via lorebase-connection.js:109-117 | 1/réponse reply-type lorebase-reply.js:407-422 ; parallèle retrieval EventBase :462-472 | Système = TOC tous entrées ready lorebase-pick-core.js:58-98 (100 entrées ≈3,2 k car.) + scène 6 msgs SANS cap lorebase-scene-core.js:19-52 ; sortie cap 9500, effort low reply-core:20-23 | Timeout 30 s :48-49 ; queue urgente/step endRun reply.js:286-294 ; pas retry ; cache provider visé (TOC fin système) pick-core:83-88, aucun `cache_control` explicite src/ | Échec/parse → 0 lore + toast reply-core:306-311. Aucune réutilisation swipe/regenerate (contrairement EventBase site 19/20) |
| 13 | LoreBase Jev Fast lorebase-jev.js:64-100, lorebase-jev-core.js:124-152 | 1/réponse ; >100 entrées : d'abord pool search | State scène 6 msgs non capée + 1 question/entrée (titre+keys) jev-core:41-57 ; ≤100 questions directes sinon 100 du pool :131-146 | Timeout 30 s jev.js:82 ; builtin Tauri timeout propre 30 s builtin-decisions.js:169-175 ; queue profil Jev reply.js:274-284 ; pas retry | Pool vide → Jev non appelé :142 (bon garde) ; échec/filter → pick vide jev-core:149-151 ; régénérer = renvoyer identique reply-core:342-346. >100 : 2 embeddings (1 batch) + 2 searches lorebase-vectors.js:284-303 |
| 14 | LoreBase keys lorebase-keys.js:175-215,248-301 | 1 entrée manquante = 1 appel ; regenerate forcé | Prompt = texte complet entrée SANS cap + ~1 key/150 tok min 6 keys-core:92-99 ; cap sortie 11 000, effort null keys-core:19-23 ; timeout 30 s | Jusqu'à 3 asks même prompt si illisible/erreur (sauf model_config/arrêt file) keys.js:178-192 ; concurrence 6/8 keys.js:49 + queue | Déjà-keyées sautées session+Qdrant :254-266 ; échec → failed session retenté Generate suivant. Stop run : appel parti non annulé `call(null)` lorebase-connection.js:109-116 |
| 15 | LoreBase vectors lorebase-vectors.js:354-434 | Generate vectors/all, save entrée, refresh édition debounce 2 s :52,645-654 | Points = passages entrée lorebase-vectors-core.js:84-93 ; batches entrées entières ≤50 points :398-411 | Retry/hedge insert (site 2) via `insertVectorItems` ; appel SANS signal d'annulation :411 (`run.isCurrent()` entre batches :400-404) | Déjà stockés bon modèle sautés (pointsMemo :154-161) ; setup embedding faux → batches restants non envoyés :405-427 (bon garde) |
| 16 | Entity-Lore name-check entity-lore.js:828-889 | 1/run tous noms due ; run auto après EventBase events>0, max 5 écritures entity-lore.js:190-199, entity-lore-core.js:46 | Candidats (nom+1 event line) + titres tous books sans cap entity-lore-prompts.js:86-114 ; cap 10 000, effort low entity-lore.js:109 | Timeout 180 s :106 ; queue signal attente seulement lorebase-connection.js:130-133 ; concurrence 3 :807-808 ; pas retry | 2ᵉ ask conditionnel si ≥1 named + keys :839-845 (titres quasi répétés). Illisibles → noms restent due, re-demandés run suivant :883-889 |
| 17 | Entity-Lore entry (+notes) entity-lore.js:1029-1048 | 1/entry due (Write at défaut 10 events ; catch-up chaque 30) entity-lore-core.js:38-46 | New/rewrite = TOUS events perso, catch-up = delta :1004-1007 ; slice à 30 000 tok avant découpage notes core:48,821-837 ; >1 slice : 1 appel notes séquentiel/slice :1037-1042 puis 1 final ; cap 14 000, timeout 180 s entity-lore.js:106-110 | Pas retry ; notes non cachées entre rewrites | Pas d'events → 0 appel catch-up :957-960 ; échec non-config = log+compté, reste due → retenté run auto suivant :984-993. Stop : appel en vol non annulé |
| 18 | Entity-Lore downstream entity-lore.js:1118-1169 | Fin run Entity-Lore | Save entrée → embeddings parties changées (`saveEntryWithVectors`) ; puis `writeMissing(BOTH)` + `regenerateKeys` des updated | Gardes : autre chat ouvert/run arrêté/LoreBase en écriture → différé run suivant :1153-1160 | Double-pay keys possible : updated sans keys → `writeMissing` écrit keys nouveau contenu, regenerate réécrit même run :1161-1165 |
| 19 | Retrieval ordinaire (base/réponse) eventbase-retrieval.js:641-793 + archives workflow:1385-1414 | 0 LLM ; embeddings keywordQuery + searchText (2 msgs défaut index.js:192, build eventbase-reply.js:47-55), dédup exacte, pièces cap 4/action retrieval:719-723,354-362 | Pièces ≤ searchPieceTokens provider (500 llamacpp → 6000) providers.js:38-111 | 1 embedding/texte partagé collections `getQueryVector` vector-api:695-728 : retry 1× après 1 s, cache LRU 256 + single-flight embedding-cache.js:29,176-322 ; timeout run retrieval 15 s constants.js:57 | Échec propre collection → run terminé (0 mémoire ce tour) ; archives échec ignorées loguées retrieval:386-419 (01-3). Réutilisation swipe/regenerate 5 min si clé identique eventbase-search-reuse.js:5-20,92-108, workflow:1363-1442 |
| 20 | Ghosting→autosync avant réponse + injections eventbase-reply.js:187-245, summarizer-injection.js:485-546 | Ghosting on : extraction tour settlé AVANT réponse (1 fenêtre) ; sinon injections = lectures DB, 0 appel LLM | Coût déplacé sur prompt génération principal : Summarizer ≤15 events/10 000 car index.js:317-327, retrieval topK 10, StoryArc bloc 10-40 lignes, StoryState ≤2000 car | Runs temporisés séparés, réponses sans mémoire si timeout timed-run.js:472-484 | Ghosting retire anciens msgs déjà lus summarizer-injection.js:284-362 |
| 21 | Tests connexion chat connection-test.js:9-43, Jev lorebase-jev.js:108-114, embedding connection-rows.js:204-220 | Clic bouton uniquement | Chat prompt fixe ~15 tok cap 1024 timeout 60 s ; Jev 1 question fabriquée 30 s ; embedding texte fixe | Hors `modelCallQueueOf` et sans signal chat/Jev/embedding test ; bouton désactivé pendant essai :223-237 | Échec toast ; aucun retry. Négligeable unitaire, invisible dans rate-limit |
| 22 | Diagnostics/preview/API production-tests.js:130-181,258-349, query-tester.js:29, eventbase-reply.js:58-87 | Clics Open Checks/Query Tester/`/vf-search`/API publique | Identiques sites 5/7/19 selon mode | Preview dryRun exclue du search-reuse workflow:1367,1545-1560 ; diagnostics embeddings directs sans cache ni signal fetch :134-144,277-320 | Chaque test/preview repaie planner/router/embeddings même texte identique (B10) |
| 23 | Édition event/import/fork eventbase-event-edits.js:72, fork eventbase-fork.js:196-203 | Édition manuelle event | 1 texte ré-embeddé (insert path, pas cache query) | Retry/hedge insert (site 2) | Fork copie vecteurs parent, 0 LLM/embedding, échoue proprement si vecteurs manquants (bon garde) |
| 24 | Prix OpenRouter (pas LLM) openrouter-model-price.js:21-35 | Ouverture dialogues link-pass/read-again | GET liste modèles complète | Ni cache, ni timeout, ni signal ; échec = warn + prix null | Coût réseau caché par dialogue (B12) |

Gardes-fous déjà présents relevés par la note 02 (à ne pas confondre avec des bugs) : window-record anti-doublon extraction (site 1), settle-lag anti-re-roll index.js:302-310, search-reuse swipe (site 19), cache embedding query exact/single-flight (site 19),
hedge-loser Standard mis en file `call-queue.js:21-24`, estimations de coût affichées avant link-pass `story-arc-links.js:358-373` et read-again `eventbase-read-again.js:83-159`, arrêt des liens après 10 échecs (site 11).

Fichiers centraux à relire en priorité (note 02) : `llm-provider-call.js`, `eventbase-workflow.js`, `vector-api.js`, `agentic-retrieval.js`, `lorebase-connection.js`, `entity-lore.js`, `story-state.js`, `sillytavern/connection-profiles.js`,
`tools/check-profile-request-signal.mjs`.

### 14.2 Annexe B — Preuves file:ligne regroupées et recoupements

Les preuves détaillées sont inline dans chaque section (§4 tableaux + détails, §5 chiffres d'exécution, §6 statuts, §7 formules, §8 inventaire). Cette annexe regroupe les **confirmations indépendantes entre agents**, exigées par la commande de ce rapport :

| Fait | Vu par | Preuve croisée |
|---|---|---|
| Rerank natif : `$score` RRF ≠ cosinus (01-1) | Agent 01 (§4, finding 1) **et** agent 10 (§7.6) | `builtin-qdrant.js:1098-1112` ; `rrfScoreScale` jamais envoyé `eventbase-retrieval.js:691-698` ; actif par défaut `index.js:410` |
| TF BM25 client détruite par dédup (01-2) | Agent 01 (finding 2) **et** agent 10 (§7.3) | `bm25-scorer.js:339-386,505-528` vs sparse correct `sparse-vector-encoder.js:57-68` |
| Corpus-IDF tronqué/non annulable (01-4) | Agent 01 (finding 4) **et** agent 10 (§7.3 IDF corpus) | `corpus-stats.js:58,110,193-205,264-267` |
| Coercition cosinus ignorée Standard sans plugin (01-5) | Agent 01 (finding 5) **et** agent 10 (§7.6) | `eventbase-retrieval.js:671-684` vs `:825-831,867-872` |
| Collisions FNV-1a surestimées (F4) | Agent 03 (F4) **et** agent 10 (§7.4) | `sparse-vector-encoder.js:12-13,29-36` ; ~0,29 collision attendue à 50k |
| Coût template ~3 500 tok / fenêtre (B1) | Agent 02 (B1, 13 968 car. mesurés) **et** agent 09 (§8.1.1, ~3 500 tok mesurés) | `eventbase-schema.js:390-398` ; `buildExtractionPrompt('')` ; `index.js:295` fenêtre 2 msgs |
| Empilement retries embeddings (B4/M11) | Agent 02 (B4) **et** agent 03 (M11) **et** agent 09 (R11) | workflow×3 × retry×4 × hedge, + transport Qdrant×3 : bornes 12 (09) vs ~48 (02/03) tranchées §8.2.3/§8.1.3 |
| Gates SKIP silencieux (Q2) | Agent 04 (Q2) **et** agent 06 (§5.2, exécution réelle) | `tools/check-host-imports.mjs:27-28`, `check-profile-request-signal.mjs:26-27` ; SKIP exit 0 observé |
| Cache négatif store builtin (M7/R4) | Agent 03 (M7) **et** agent 04 (R4) | `builtin-store.js:75-81,46-64` |
| Transport Request cassé (F5/S5) | Agent 03 (F5) **et** agent 04 (S5) | `builtin-transport.js:14-36` |
| Trou clé search-reuse objets exclus (01-13/B13) | Agent 01 (finding 13) **et** agent 02 (B13) | `eventbase-search-reuse.js:19-36` |
| Absence de budget d'injection (01-7/rang 16) | Agent 01 (finding 7), agent 05 (rang 16 NON FAIT), agent 10 (§7.7) | `eventbase-injection-core.js:7-8` « No hard character budget » toujours au HEAD |
| Aucun banc étiqueté (rang 20/33) | Agent 05 (§6.3), agent 10 (§7.11), agent 08 (§10.2-1) | `tests/fixtures/` sans jeu de ranking ; tests à scores fabriqués |

**Contradictions tranchées nommément dans ce rapport** (récapitulatif) :

- **C1 « rangs faits » vs angles morts** (§6.7) : les audits avaient raison, H0 a fermé.
- **Coût synchro 02 vs modèle 09** (§8.2.3) : 100 messages/50 fenêtres (~175 k tok de template) vs 100 tours/100 fenêtres (~350 k tok) ; chiffre retenu : **~3 500 tok fixes/fenêtre**, unités explicites dans le tableau §8.2.3.
- **Pire cas retries embeddings 12 vs ~48** (§8.1.3) : 12 = retry×workflow au niveau vector-api ; ~48 inclut le niveau transport Qdrant (M11). Les deux bornes sont vraies selon le niveau compté.
- **« Rangs 1-5 faits » des travaux vs H0** : voir C1.
- **C2 purge collections retirées** : politique (a) suivie, (b) abandonnée (§6.7).
- **C5 schéma 1.5 proposé vs 1.4 réel** : aucune migration commencée des deux côtés (fork et amont Dev).

### 14.3 Annexe C — Sources web et papiers avec URLs

**Papiers (§10, arXiv vérifiés par la note 08) :**

- GraphRAG : https://arxiv.org/abs/2404.16130 · code https://github.com/microsoft/graphrag
- LightRAG : https://arxiv.org/abs/2410.05779
- HippoRAG : https://arxiv.org/abs/2405.14831
- HippoRAG 2 : https://arxiv.org/abs/2502.14802
- RAPTOR : https://arxiv.org/abs/2401.18059
- Mem0 : https://arxiv.org/abs/2504.19413
- A-MEM : https://arxiv.org/abs/2502.12110
- MemoryOS : https://arxiv.org/abs/2506.06326
- MemGPT : https://arxiv.org/abs/2310.08560
- Sleep-time compute : https://arxiv.org/abs/2504.13171 · https://letta.com/blog/sleep-time-compute
- MemoryBank : https://arxiv.org/abs/2305.10250
- Zep : https://arxiv.org/abs/2501.13956 · Graphiti https://github.com/getzep/graphiti
- LoCoMo : https://arxiv.org/abs/2312.17487 · https://snap-research.github.io/locomo/
- LongMemEval : https://arxiv.org/abs/2410.10813
- HyDE : https://arxiv.org/abs/2212.10496
- SPLADE : https://github.com/naver/splade (chiffres BEIR secondaires : https://balazscsorba.com/blog/splade-learned-sparse-retrieval)
- RRF (OpenSearch) : https://docs.opensearch.org/latest/vector-search/ai-search/hybrid-search/rrf
- Cross-encoders on-device : https://arxiv.org/html/2305.11744v1 · https://arxiv.org/html/2510.15620
- MMR : https://www.cs.cmu.edu/~jgc/publication/The_Use_MMR_Diversity_Based_LTMIR_1998.pdf
- Ragas : https://docs.ragas.io/en/stable/concepts/metrics/available_metrics/
- Résolution d'entités : https://neo4j.com/labs/agent-memory/explanation/resolution-deduplication/ · https://helix-db.com/content/guides/entity-resolution-for-knowledge-graphs-built-by-an-llm
- Taxonomie cognitive : https://aiagentmemory.org/articles/ai-agents-memory-types · https://arxiv.org/html/2602.19320v1 (préprint, prudence)

**Extensions concurrentes (§9, sources primaires de la note 07) :**

- VectFox (a) : https://github.com/KritBlade/VectFox · https://github.com/KritBlade/VectFox/blob/main/Doc/getting-started/install.md · https://github.com/KritBlade/VectFox/blob/main/Doc/getting-started/types-of-memory.md · https://github.com/KritBlade/VectFox/blob/main/Doc/features/recent-memory.md · https://github.com/KritBlade/VectFox/blob/main/Doc/features/multi-language.md · manifeste https://raw.githubusercontent.com/KritBlade/VectFox/main/manifest.json
- VectTauri préexistant (b) : https://github.com/lunarcadedigital/VectTauri · manifeste https://raw.githubusercontent.com/lunarcadedigital/VectTauri/main/manifest.json
- Ce dépôt (c) : https://github.com/Samsli69/VectTauri · manifeste https://raw.githubusercontent.com/Samsli69/VectTauri/main/manifest.json
- ST-BME : https://github.com/Youzini-afk/ST-Bionic-Memory-Ecology/blob/main/README.en.md · https://github.com/Youzini-afk/ST-Bionic-Memory-Ecology/blob/main/docs/features/history-safety.md
- Smart-Memory : https://github.com/senjinthedragon/Smart-Memory
- ST natif : https://docs.sillytavern.app/extensions/summarize/ · https://docs.sillytavern.app/extensions/chat-vectorization/ · https://docs.sillytavern.app/usage/core-concepts/data-bank/ · https://docs.sillytavern.app/usage/core-concepts/worldinfo/ · https://docs.sillytavern.app/extensions/smart-context/
- Qvink : https://raw.githubusercontent.com/qvink/SillyTavern-MessageSummarize/master/README.md
- Summaryception : https://raw.githubusercontent.com/Lodactio/Extension-Summaryception/main/README.md
- Memory Books : https://github.com/aikohanasaki/SillyTavern-MemoryBooks · https://raw.githubusercontent.com/aikohanasaki/SillyTavern-MemoryBooks/main/USER_GUIDE.md · https://raw.githubusercontent.com/aikohanasaki/SillyTavern-MemoryBooks/main/Start_Here.md
- CharMemory : https://raw.githubusercontent.com/bal-spec/sillytavern-character-memory/master/README.md
- ReMemory : https://github.com/InspectorCaracal/SillyTavern-ReMemory
- STARmem : https://raw.githubusercontent.com/EvaL3n4/SillyTavern-STARmem/blob/main/README.md
- MVU : https://github.com/MagicalAstrogy/MagVarUpdate · https://raw.githubusercontent.com/KritBlade/mvu-helper/main/README.md
- RisuAI : https://github.com/kwaroran/Risuai · https://github.com/kwaroran/Risuai/pull/717 · https://deepwiki.com/kwaroran/Risuai/5.1-memory-systems (secondaire)
- KoboldCpp : https://github.com/LostRuins/koboldcpp/wiki · https://koboldcpp.net/docs/features/lite
- Memory Layers : https://github.com/SAWA-25/SillyTavern-MemoryLayers
- InlineSummary : https://github.com/Kristyku/InlineSummary
- Non approfondies (features non affirmées) : https://github.com/ICSLI/SillyTavern-UwU-Memory · https://github.com/khangdh0202/SillyTavern-MemoryWeaver · https://github.com/TheDartDragon/Dragon-Memories-Manager · https://github.com/ShinRalexis/Silly-Tavern-MemPalace-Extension · https://www.reddit.com/r/SillyTavernAI/comments/1me1i6e/release_arkhonmemoryst_local_persistent_memory/ · https://www.reddit.com/r/SillyTavernAI/comments/1wnydne/summaryception_memory_books_etc_whats_the_best/

**Anciens rapports et corpus local (§6) :**

- `RAPPORT-AUDIT.md` (269 l., HEAD `c1b6fb3c` d'époque) ; `RAPPORT-AUDIT-annexe-idees.md` (1365 l., 37 fiches) ;
- `vecttauri-research/reports/Documentation complète, audit et roadmap RP — VectTauri.md` (461 l.) ; `VectTauri features and performance.md` (126 l., 21 leviers) ; `VectTauri travaux décembre 2026.md` (179 l.) ; `H0 — état final.md` (52 l.) ;
- `vecttauri-research/audit/01-transport-backends-tauri.md` (270 l.) ; `02-moteur-memoire-rp-et-optimisations.md` (256 l.) ; `03-recherche-rp-et-axes-amelioration.md` (288 l., 8 axes) ;
- `docs/superpowers/` : 6 specs + 6 plans (abandoned-route-memory, current-earlier-labels, event-variety, presence-hints, swipe-search-reuse, auto-sync-new-chats).

> **Encadré — Verdict final.** VectTauri n'a pas un problème de conception : il a un problème de calibration et de mesure. Corriger d'abord ce que les scores prétendent être, brancher ensuite le ledger qui rendra le coût observable, installer enfin le banc qui
> rendra la qualité falsifiable — et seulement alors appliquer les papiers et piquer les concurrents.


