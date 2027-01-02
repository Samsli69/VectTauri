# Audit des concepts et fonctionnalités d'IA de VectTauri

**Mémoire longue, RAG, lore et évaluation : comprendre, vérifier et transmettre**

| | |
|---|---|
| **Projet audité** | VectTauri 2.0.0 — extension de mémoire pour TauriTavern / SillyTavern |
| **Commit de référence** | `301c129eba4b7ec2678a8035170ed4ab19150fa3` (1er janvier 2027) |
| **Date du rapport** | 2 janvier 2027 |
| **Périmètre** | 20 domaines fonctionnels, 449 fichiers JavaScript dans `src/` (dont 4 vendor), 107 279 lignes de source hors vendor |
| **Vérification** | Suite complète : 7 719 tests réussis, 6 ignorés, code de sortie 0 ; couverture : 90,13 % de lignes |
| **Nature** | Audit technique et pédagogique, revue contradictoire, sans modification du code applicatif |
| **Public** | Développeurs, mainteneurs, utilisateurs avancés et toute personne voulant comprendre l'IA réellement mise en œuvre |

> **Ce document n'est pas une documentation marketing.** Il décrit ce que le code fait, ce qu'il ne fait pas, ce qui est vérifié et ce qui reste incertain. Les affirmations structurantes sont rattachées à des fichiers et à des lignes du checkout audité. Les divergences avec le README sont signalées plutôt que lissées.

# Résumé exécutif

## Le verdict en trois idées

**VectTauri est une organisation de mémoire augmentée pour jeu de rôle, pas un modèle d'IA.** Il transforme la conversation en événements structurés, les indexe dans une base vectorielle, puis réinjecte les souvenirs, le lore et une synthèse d'état au bon moment dans le prompt du modèle de chat. L'audit confirme que cette chaîne est réelle, cohérente, bien testée et plus ambitieuse que ce que laissent voir la plupart des extensions de mémoire.

**Sa force est l'architecture :** deux boucles clairement séparées (écriture de la mémoire et lecture/récupération), une recherche hybride dense + BM25 avec fusion et reclassement, des garde-fous d'exécution (délais, files, replis), et des outils d'observation rares dans cet écosystème (trace de récupération, Recall Lab, banc LoreBase, sources des souvenirs).

**Sa faiblesse principale est la preuve de qualité en conditions réelles, suivie de la lisibilité des coûts et de la documentation.** Les 7 719 tests validés portent sur des règles internes simulées. Les mesures existantes de la qualité de la mémoire sont parcellaires, partiellement reproductibles, et ne couvrent ni l'extraction ni la génération RP de bout en bout. Plusieurs affirmations du README sont plus optimistes que le code, en particulier sur ce qui est « envoyé », sur le coût des embeddings et sur le nombre d'appels réseau.

## Chiffres clés

| Élément | Valeur constatée |
|---|---|
| Domaines fonctionnels dans `src/features/` | 20 |
| Fichiers JavaScript dans `src/` | 449, dont 326 dans `src/features/` et 4 dans `src/vendor/` (445 hors vendor) |
| Lignes de source hors vendor | 107 279 |
| Suite complète exécutée sur le commit audité | **7 719 tests réussis**, 6 ignorés (7 725) ; 411 fichiers verts, 1 ignoré ; code de sortie 0 |
| Couverture | **90,13 % de lignes**, 83,62 % de branches, 93,15 % de fonctions ; 48 planchers critiques tenus |
| Qualité de récupération mesurée | Outil Recall Lab livré ; résultats historiques limités à quelques jeux, sans snapshot complet des réglages, sans mesure de génération |
| Appels réels à un fournisseur LLM / Qdrant / TauriTavern | **Aucun** dans cet audit ; seulement des hôtes et backends simulés |
| Entraînement / fine-tuning | **Aucun** : l'extension orchestre des modèles externes ou locaux |

## Six messages clés

1. **Une vraie chaîne RAG, en deux boucles.** La boucle d'écriture extrait de 0 à plusieurs événements par fenêtre de chat, avec un schéma contrôlé (1.7) et un vocabulaire de 18 types. La boucle de lecture combine plusieurs signaux — similarité dense, BM25, filtres, re-rank, déduplication, diversité par type — et injecte plusieurs blocs complémentaires : EventBase, événements récents, faits épinglés, Story State, citations exactes, lore choisi.

2. **L'IA n'est pas partout, et c'est un bon point.** La majorité du code est déterministe : fenêtrage, validation, filtres, BM25, fusion, budget, ghosting, nettoyage, sécurité des blocs. Les LLM interviennent surtout pour **extraire**, **planifier**, **router**, **choisir du lore**, **rédiger ou corriger des fiches**, **résumer la situation présente** et **proposer des annotations d'évaluation**. Le « Agent Mode » est un planificateur de requêtes ponctuel, pas une boucle autonome ; le « re-rank » est une formule pondérée, pas un cross-encoder neuronal.

3. **Le socle d'ingénierie est solide.** Les runs sont sérialisés, reprenables, idempotents, bornés par des délais et protégés par des journaux de fenêtres et des empreintes. Les pannes de récupération, de planner ou de lore n'empêchent pas la réponse de partir. Les clés sont traitées hors des réglages ordinaires. C'est le produit d'un travail long et discipliné.

4. **La qualité réelle n'est pas démontrée à la hauteur des ambitions.** Les tests unitaires sont abondants, mais ils vérifient ce que les auteurs ont spécifié face à des hôtes simulés. Recall Lab mesure la récupération d'événements étiquetés, pas la pertinence d'une réponse RP ; le banc LoreBase juge avec le modèle LoreBase lui-même. Les 14 rapports historiques de Recall Lab sont absents du dépôt et le harnais du protocole n'est pas versionné. Une évaluation de bout en bout, sur de vraies parties et de vrais fournisseurs, reste le principal chantier.

5. **Les coûts doivent être lus avec prudence.** Par défaut, l'auto-sync extrait environ un tour à la fois (fenêtre de 2 messages) : le nombre d'appels LLM croît donc avec le nombre de tours. La mémoire consciente — quand l'option **Show stored events to the extractor** est activée, désactivée par défaut — ajoute des appels d'embedding par fenêtre, que le README résume pourtant par « aucun appel modèle en plus ». Le suivi de dépenses ne couvre pas les embeddings, et l'estimateur de vectorisation exclut les embeddings, les réessais et les liens StoryArc. Les plafonds locaux sont utiles mais partiels.

6. **La documentation est riche mais pas toujours fiable.** L'audit relève plusieurs dizaines de nuances ou d'écarts vérifiés : « Query Tester : rien n'est envoyé », « RRF en un seul appel », hedge limité aux insertions, file d'embeddings limitée aux insertions, `eventBase.search()` limité à Qdrant, rapports Recall Lab absents du dépôt, limite de 20 rapports du testeur LoreBase, budgets par défaut plus actifs que les seuls interrupteurs « partagé/adaptatif », etc. Ces points ne remettent pas en cause l'architecture ; ils réduisent la confiance qu'on peut accorder à la documentation seule.

## Ce que le projet réussit le mieux

- **La traçabilité des souvenirs.** Chaque événement connaît sa fenêtre et ses empreintes de messages ; Last retrieval expose les scores et les causes de rejet ; « Where were we? » et le reçu « N souvenirs utilisés » rendent la mémoire visible. C'est un niveau de transparence rare.
- **La récupération hybride.** Le projet ne se contente pas d'un embedding : BM25+ avec tokenisation CJK, vecteurs sparse sur Qdrant, RRF, re-rank multi-critères, déduplication, diversité, rappel des fils ouverts et des dates. Les compromis et les dépendances sont documentés et mesurables.
- **La séparation des rôles du lore.** LoreBase **choisit**, Entity-Lore **rédige**, Living Lore **corrige**, StoryArc **relie et route**. L'utilisateur garde le lorebook d'origine ; les mises à jour vivantes restent dans l'état du chat, avec preuve, verrou et annulation.
- **La prudence par défaut sur les fonctions coûteuses.** Summarizer, Ghosting, Agent Mode, StoryArc, LoreBase, Entity-Lore, Living Lore, Story State, Core Facts et la mémoire consciente sont désactivés par défaut. En revanche, neuf réglages de continuité sont actifs sur une installation neuve : profil automatique, budget de scène, citations exactes, Memory tiers, consolidation, rappel des fils et des dates, indices d'état et évolution des personnages (`src/index.js:396-409`). Le réglage initial est donc déjà enrichi, pas « minimal ».
- **L'effort de test et de contrôle.** 7 719 tests, des planchers de couverture par module, des contrats documentaires, une CI avec SillyTavern épinglé et un audit des dépendances de production. Les tests ne valident pas la qualité, mais ils limitent fortement les régressions de comportement.

## Ce qui mérite une action prioritaire

| Priorité | Sujet | Pourquoi |
|---|---|---|
| **P0** | **Évaluation de bout en bout** | Sans mesure de l'extraction, de la récupération et de la génération sur de vrais chats, la valeur réelle reste une hypothèse. Le harnais Recall Lab doit être versionné et les rapports doivent rester disponibles. |
| **P1** | **Coûts complets et prévisibles** | Compter embeddings, appels Agent Mode/StoryArc, liens et réessais ; corriger le vocabulaire « appel modèle » ; afficher une estimation par tour et par session ; intégrer les embeddings au suivi de dépenses. |
| **P1** | **Fiabilité d'extraction** | Sortie JSON non imposée par schéma ; ajouter une validation plus forte, des réessais ciblés et des métriques d'échec ; documenter ce qui arrive aux événements en cas de sortie invalide. |
| **P1** | **Sécurité et confidentialité** | Les données RP vont chez les fournisseurs ; les rapports, exports et journaux peuvent contenir du contenu ; aucun filtre sémantique d'injection de prompt n'a été identifié. Clarifier les flux, expurger les exports et tester les attaques simples. |
| **P1** | **Fidélité des outils de diagnostic** | Le Query Tester ne rejoue pas le profil, le budget de scène ni le finalize et peut envoyer des embeddings/appels LLM malgré le libellé « Nothing is sent ». Le corriger ou renommer ses promesses. |
| **P1** | **Réduction de la dette documentaire** | Corriger les écarts listés dans les sections 5 à 9 et étendre `tests/docs-truth.test.js` aux promesses qui comptent (coût, réseau, portée des fonctions). |
| **P2** | **Lisibilité des réglages et des défauts** | Le budget de scène et le profil automatique sont actifs par défaut, ce qui déclenche un finalize partagé même quand les interrupteurs partagé/adaptatif sont éteints. Rendre ce comportement visible et étendre le Try-it preset existant en presets cohérents. |
| **P2** | **Dépendance à Qdrant** | Agent Mode, StoryArc, LoreBase, Entity-Lore (par ricochet) et Living Lore nécessitent Qdrant ; Standard a un rappel lexical limité aux candidats ANN. Le dire clairement dans les recommandations d'installation et tester davantage le chemin Standard. |

## Ce que ce rapport ne peut pas conclure

- Il ne mesure pas la **qualité littéraire** ni la **cohérence narrative** des réponses produites avec la mémoire.
- Il n'a lancé ni TauriTavern, ni Qdrant, ni fournisseur LLM réel ; les tests utilisent des hôtes simulés.
- Il n'a pas exécuté les tests Playwright de bout en bout, ni les contrôles d'imports d'hôte qui exigent un checkout SillyTavern (`ST_ROOT`).
- Il ne démontre pas l'absence de vulnérabilités de sécurité ; il identifie des surfaces et des limites.
- Les chiffres de qualité et de coût cités par le projet (Recall Lab, banc LoreBase) sont traités comme des résultats **déclarés** lorsqu'ils n'ont pas pu être reproduits.

## Comment lire la suite

Le rapport est conçu comme un ensemble :

1. **Comprendre** — chapitre 2 : concepts d'IA, définitions, exemples et ce que le code fait réellement.
2. **Voir** — chapitre 3 : C4 (contexte, conteneurs, composants), cas d'utilisation, séquences, puis chapitre 10 : modèle de données Merise (MCD/MLD).
3. **Suivre** — chapitre 4 : ordre d'exécution complet, du démarrage à l'après-réponse.
4. **Vérifier** — chapitres 5 à 9 : audits détaillés, avec références et écarts ; chapitre 12 : vérification contradictoire.
5. **Décider** — chapitre 11 : synthèse, limites et recommandations priorisées ; chapitre 13 : glossaire et index.

Les sections d'audit 5 à 9 comportent chacune leur propre résumé. Les preuves sont citées sous la forme `chemin/fichier.js:lignes`. Les logs de la suite et de la couverture sont conservés dans `audit-ia/evidence/`.

## Sommaire

- [1. Cadre, périmètre et méthode](#ch-1)
- [2. Concepts d'IA mis en œuvre](#ch-2)
- [3. Architecture et diagrammes](#ch-3)
- [4. Ordre d'exécution de bout en bout](#ch-4)
- [5. Extraction et synchronisation EventBase](#ch-5)
- [6. EventBase — récupération, réordonnancement, budget et injection](#ch-6)
- [7. Embeddings, backends vectoriels, moteur de recherche et appels LLM](#ch-7)
- [8. Lore et narration : sélection, écriture et entretien du lore par IA](#ch-8)
- [9. Exploitation, évaluation, sécurité et interfaces](#ch-9)
- [10. Données et modèle Merise](#ch-10)
- [11. Synthèse, limites et recommandations](#ch-11)
- [12. Vérification contradictoire](#ch-12)
- [13. Glossaire et index](#ch-13)

<a id="ch-1"></a>

# 1. Cadre, périmètre et méthode

## 1.1 Pourquoi cet audit

VectTauri n'est pas un simple « plugin de recherche vectorielle » : c'est une couche de mémoire et de contexte pour jeu de rôle qui combine plusieurs techniques d'intelligence artificielle et de recherche d'information. Pour comprendre ce que le projet fait réellement, il ne suffit pas de lister les appels à un modèle. Il faut répondre à quatre questions distinctes :

1. **Quels concepts d'IA sont utilisés, et pour quoi faire ?** (embeddings, recherche vectorielle, BM25, fusion hybride, reclassement, extraction structurée par LLM, planification de requêtes, jugement par LLM, etc.)
2. **Quand et dans quel ordre ces traitements s'exécutent-ils ?** Avant, pendant et après une réponse ; lors de la vectorisation d'un chat ; au démarrage ; après suppression d'un message.
3. **Que fait chaque fonctionnalité, avec quelles données, quels appels payants et quelles limites ?**
4. **Le dispositif tient-il ses promesses ?** Le code, les tests et la documentation disent-ils la même chose ? Quels sont les points forts, les dépendances, les risques et les zones non vérifiées ?

Ce rapport est un **audit fonctionnel et technique de la couche IA**. Il n'est ni un audit de sécurité offensif, ni un banc de qualité des modèles, ni un audit juridique. Il vise à être lisible par un lecteur non spécialiste tout en restant traçable jusqu'au code.

## 1.2 Objet audité et instantané

| Élément | Valeur constatée |
|---|---|
| Dépôt | `VectTauri` (adaptation de VectFox à TauriTavern) |
| Chemin audité | `/home/sam/Documents/VectTauri` |
| Commit de référence | `301c129eba4b7ec2678a8035170ed4ab19150fa3` |
| Date du commit | 2027-01-01 23:38:32 +01:00 |
| Date de l'audit | 2027-01-02 |
| Version déclarée | `2.0.0` (`manifest.json`, `package.json`) |
| Nature du livrable | Extension TauriTavern / SillyTavern, pas application autonome |
| Point d'entrée | `index.js` → `src/index.js` |
| Licence | AGPL-3.0-only |
| Environnement d'exécution des tests | Node `v26.15.1`, npm `11.21.3`, Linux, dépôt local sans `ST_ROOT` |
| Date/heure de l'audit | 2 janvier 2027 (tests exécutés à partir de 19:03, heure de Paris) |

Le point d'entrée racine est volontairement mince : il importe `src/index.js` (dont l'exécution enregistre l'extension) et réexporte `onUpdate` (`index.js:1-4`). Le manifeste déclare l'intercepteur de génération `vecttauri_rearrangeChat` (`manifest.json`), qui constitue le cœur du branchement « avant réponse ».

**Volumétrie du code au moment de l'audit** (mesures effectuées sur le checkout) :

| Périmètre | Fichiers JS | Remarque |
|---|---:|---|
| `src/features/` | 326 | 20 domaines fonctionnels |
| `src/shared/` | 79 | logique partagée et contrats |
| `src/sillytavern/` | 26 | adaptateurs vers l'hôte |
| `src/app/` | 13 | démarrage et migrations |
| `src/vendor/` | 4 | bibliothèques embarquées |
| `src/index.js` | 1 | point d'entrée |
| `src/` (total) | 449 | 107 279 lignes hors `src/vendor/` |
| `tests/` | 417 fichiers JS (dont 412 tests) | 117 909 lignes au total, dont 114 875 pour les 412 tests |

Les 20 domaines de `src/features/` sont : `agent-tools`, `collections`, `database-browser`, `diagnostics`, `embedding`, `entity-lore`, `eventbase`, `keyword-search`, `living-lore`, `llm-provider`, `lorebase`, `public-api`, `recall-lab`, `recap`, `reply-lore`, `settings-panel`, `slash-commands`, `text-cleaning`, `vector-backend`, `vecttauri`. Le dossier `src/app/` ajoute les migrations de réglages ; `src/shared/` porte les budgets, constantes, nettoyage, formats et contrats partagés.

**Vérifications exécutées pour cet audit** :

| Contrôle | Résultat | Portée |
|---|---|---|
| `npm test` (ESLint, knip ×2, jscpd, graphe d'imports, signal de profil, Vitest) | **Réussi**, code de sortie 0 | 411 fichiers de tests réussis, 1 ignoré ; **7 719 tests réussis, 6 ignorés** ; 2 avertissements ESLint, 0 erreur |
| `npm test` — contrôles hôtes | **Ignorés** | `check:host-imports` et `check:profile-request-signal` exigent un checkout SillyTavern (`ST_ROOT`), absent de ce poste |
| `npm run test:coverage` | **Réussi**, code de sortie 0 | Lignes 90,13 %, branches 83,62 %, fonctions 93,15 %, instructions 89,07 % ; 48 planchers critiques tenus ; 10 modules UI/mountless signalés hors seuil |
| Lecture statique et croisement documentaire | Réalisés | Toutes les sections du rapport |
| Appels réels à un fournisseur LLM / Qdrant | **Non réalisés** | Les tests utilisent des hôtes simulés ; cet audit ne mesure ni latence réelle, ni facture, ni qualité de génération |

Le journal complet de la suite est conservé dans `audit-ia/evidence/npm-test.log`. Le relevé de couverture est dans `audit-ia/evidence/npm-test-coverage.log`.

> **Limite importante.** Un test vert prouve qu'un comportement correspond à ce que les auteurs ont spécifié et simulé ; il ne prouve pas la qualité littéraire des souvenirs, la pertinence des événements extraits sur une vraie campagne, ni la compatibilité avec chaque version de TauriTavern. Les mesures de qualité existantes (Recall Lab, banc LoreBase) sont documentées dans le dépôt, mais elles n'ont pas été rejouées avec de vrais modèles pendant cet audit.

## 1.3 Périmètre inclus et exclus

**Inclus** :

- les 20 domaines fonctionnels et leurs interactions ;
- les appels à des modèles externes ou locaux : extraction EventBase, Agent Mode, StoryArc, Story State, LoreBase, Jev, Entity-Lore, Living Lore, juges d'évaluation ;
- les traitements de recherche : embeddings, similarité, recherche vectorielle, BM25, hybridation, RRF, reclassement ;
- l'injection dans le prompt, les budgets de tokens, le ghosting, le cache, les délais, les reprises et les replis ;
- les données, leur cycle de vie, leur suppression et leur portée (chat, personnage, compte) ;
- l'évaluation (Recall Lab, banc LoreBase), les diagnostics, l'API publique et les outils agent ;
- la sécurité des clés et la confidentialité des données envoyées aux fournisseurs ;
- la véracité de la documentation sur les points structurants.

**Exclus** :

- le code interne de TauriTavern, de SillyTavern, de Qdrant et des fournisseurs LLM ;
- l'entraînement, le fine-tuning ou la quantification de modèles — VectTauri n'en fait pas : il consomme des modèles via des API et des fournisseurs d'embeddings ;
- l'audit de sécurité complet (injection de prompt, contournement d'autorisations, test d'intrusion) ;
- les tests de charge à grande échelle et les campagnes de mesure avec de vrais utilisateurs ;
- les fonctionnalités retirées ou historiques, sauf lorsqu'elles éclairent une migration ou une limite actuelle.

## 1.4 Ce que « concept d'IA » recouvre dans ce rapport

Trois familles sont distinguées, car elles n'ont ni le même coût ni les mêmes risques :

1. **Les modèles de langage (LLM)** : ils lisent un texte et produisent une sortie. Ils servent ici à extraire des événements et des mises à jour, planifier des recherches, router une question vers un fil narratif, choisir des entrées de lorebook, écrire ou corriger une entrée, résumer la situation, ou encore proposer des annotations d'évaluation. Chaque appel est payant (ou coûteux en temps local) et peut échouer.
2. **Les représentations vectorielles et la recherche** : un modèle d'embedding transforme un texte en vecteur ; la similarité entre vecteurs permet de retrouver une scène par le sens, tandis que BM25 retrouve les mots exacts. La combinaison des deux signaux, leur fusion et le reclassement sont au cœur de la qualité de rappel. Ce sont des techniques de recherche d'information et d'apprentissage représentationnel, pas des « agents ».
3. **Les motifs d'ingénierie autour de l'IA** : décomposition d'une requête (Agent Mode), sélection d'un chemin (StoryArc), « LLM-as-a-judge » pour le banc LoreBase, repli sur des heuristiques, budget de contexte, caches, files d'attente, disjoncteurs, délais et télémétrie. Ces motifs déterminent autant l'expérience que le modèle choisi.

Le rapport signale les cas où un mécanisme souvent associé à l'IA est en réalité **déterministe** : par exemple, les suggestions de fusion de noms de StoryArc sont un simple rapprochement de parties de noms, sans LLM ; le nettoyage de texte est fondé sur des expressions régulières ; le re-rank final par défaut est une formule pondérée calculée localement. Inversement, des composants non génératifs comme BM25 ou RRF sont traités comme des concepts IA au sens large, car ils conditionnent ce que le modèle reçoit.

**Ce que VectTauri ne fait pas avec l'IA** : il n'entraîne pas de modèle, ne modifie pas les poids, ne fait pas de génération d'images et ne construit pas de graphe de connaissances par apprentissage. Les vecteurs et les liens narratifs sont produits ou écrits à partir de modèles, mais stockés et exploitérés par du code classique.

## 1.5 Démarche et contrôle croisé

L'audit a été mené en plusieurs passes :

1. **Cadrage et cartographie** : lecture du manifeste, du point d'entrée, des scripts, du README et des documentations de fonctionnalités ; inventaire des domaines ; fixation du commit.
2. **Audits spécialisés en parallèle** : extraction EventBase ; récupération, injection et Agent Mode ; embeddings, backend vectoriel et couche LLM ; lore et narration ; exploitation, évaluation, sécurité et interfaces. Chaque agent a lu le code source et cité des lignes précises.
3. **Modélisation** : diagrammes C4, cas d'utilisation, séquences, MCD et MLD Merise, reconstruits à partir des structures de données réellement écrites.
4. **Vérification contradictoire** : un relecteur distinct reprend les affirmations critiques, contrôle les sources et signale les écarts. La matrice de vérification figure en section 12.
5. **Intégration et contrôle final** : le lead harmonise les sections, supprime les doublons, vérifie les renvois et produit le rapport principal.

La règle appliquée est simple : **le code d'exécution prime sur la documentation**. Le README est très détaillé et souvent fiable, mais il peut décrire un comportement prévu, un réglage avancé ou une version antérieure. Chaque affirmation structurante est donc adossée à un fichier et, autant que possible, à des lignes. Les tests sont utilisés comme seconde source, jamais comme preuve suffisante d'une intention.

Trois statuts sont utilisés dans les fiches et la matrice :

- **Confirmé** : le comportement est lisible dans le code et, si disponible, couvert par un test ciblé ;
- **À nuancer** : le code confirme une partie de l'affirmation, mais la formulation du README ou de la documentation est plus large que la réalité ;
- **Écart** : la documentation ou une interface promet un comportement que le code ne réalise pas dans les conditions décrites ;
- **Non vérifié** : une vérification exigerait un fournisseur réel, une version précise de l'hôte ou une mesure que cet audit n'a pas faite.

## 1.6 Conventions de lecture des références

- `src/...:L12-L34` désigne un fichier et une plage de lignes du checkout audité. Les numéros peuvent se décaler après modification du dépôt ; la date et le commit servent de référence.
- Les noms de réglages sont ceux du stockage (`extension_settings.vecttauri`), pas nécessairement les libellés de l'interface. Exemple : `eventbase_rerank_w_cosine`.
- « Standard » désigne le backend vectoriel intégré à VectTauri/hôte, « Qdrant » le backend Qdrant direct, et « Similharity » le shim HTTP intégré au WebView. Les trois chemins de recherche sont notés A1, A2 et A3, comme dans le projet.
- Un « run » désigne une exécution unitaire de la lecture d'un chat ou d'une branche (auto-sync, vectorisation complète, relecture). Les fenêtres sont les groupes de messages soumis au modèle d'extraction.
- Les appels « payants » désignent les appels à un LLM ou à un fournisseur d'embeddings distant ; un modèle local a un coût de calcul et de latence, même sans facturation à l'usage.

## 1.7 Carte générale du dépôt

| Couche | Rôle | Exemples de modules |
|---|---|---|
| Entrée et cycle de vie | Enregistrement des hooks, ordre de démarrage, migration des réglages | `src/index.js`, `src/app/network-startup.js` |
| Mémoire événementielle | Extraction, stockage, recherche, injection | `src/features/eventbase/` |
| Ajouts VectTauri | Story State, Core Facts, inspecteur de récupération | `src/features/vecttauri/` |
| Recherche et stockage | Embeddings, backends, BM25, fusion, cache | `src/features/embedding/`, `src/features/vector-backend/`, `src/features/keyword-search/` |
| Modèles | Résolution des connexions, appels, JSON, files, délais, coûts | `src/features/llm-provider/` |
| Lore et narration | LoreBase, Entity-Lore, Living Lore, StoryArc, Reply Lore | `src/features/lorebase/`, `src/features/entity-lore/`, `src/features/living-lore/`, `src/features/eventbase/` |
| Évaluation et observabilité | Recall Lab, diagnostics, journaux, reçus mémoire | `src/features/recall-lab/`, `src/features/diagnostics/`, `src/features/recap/` |
| Interfaces | Réglages, pages, commandes, API publique, outils agent | `src/features/settings-panel/`, `src/features/slash-commands/`, `src/features/public-api/`, `src/features/agent-tools/` |
| Adaptateurs hôte | Événements, chats, lorebooks, secrets, profils | `src/sillytavern/` |
| Socle partagé | Budgets, nettoyage, formats, empreintes, verrous | `src/shared/` |

## 1.8 Repères de lecture pour la suite

Le rapport suit l'ordre suivant :

- **section 2** : les concepts d'IA, expliqués simplement puis rattachés au code ;
- **section 3** : l'architecture C4 et les diagrammes de séquence (le dossier `audit-ia/diagrams/` contient les sources) ;
- **section 4** : l'ordre d'exécution complet, du démarrage à l'après-réponse ;
- **sections 5 et 6** : les fonctionnalités EventBase, extraction puis récupération/injection ;
- **section 7** : embeddings, backend vectoriel et couche LLM ;
- **section 8** : lore, narration et évaluation associée ;
- **section 9** : exploitation, interfaces, sécurité, performances et tests ;
- **section 10** : le modèle de données Merise ;
- **section 11** : synthèse, limites, recommandations ;
- **section 12** : vérification contradictoire et matrice de preuves ;
- **section 13** : glossaire et index.

Les sections techniques détaillées produites par les agents sont conservées dans `audit-ia/sections/`. Le rapport principal les reprend, les hiérarchise et renvoie vers elles pour les fiches exhaustives. Les rapports de vérification complémentaires 12b, 12c et 12d y figurent également ; la section 12 en synthétise les conclusions.


---

<a id="ch-2"></a>

# 2. Concepts d'IA mis en œuvre

## 2.0 Comment lire ce chapitre

Ce chapitre explique chaque concept d'IA utilisé par VectTauri avec trois niveaux de lecture :

1. **l'idée** : que fait la technique, en langage ordinaire ;
2. **le rôle dans VectTauri** : à quel moment elle intervient et pour quel résultat ;
3. **la réalité du code** : où elle est implémentée et avec quelles limites.

Les concepts sont présentés dans l'ordre où ils participent à la boucle de mémoire : comprendre le problème (2.1), transformer le texte en représentations (2.2), les stocker et les chercher (2.3 à 2.6), extraire de la mémoire avec un LLM (2.7), piloter la sélection et la rédaction (2.8 à 2.9), puis mesurer et exploiter le système (2.10 à 2.12). Le tableau de synthèse final (2.14) relie chaque concept à ses fichiers.

> **À retenir d'emblée.** VectTauri ne réentraîne aucun modèle. Son intelligence vient de **l'assemblage** de modèles existants (embeddings, LLM, modèle de décision Jev) et d'algorithmes de recherche, de filtrage, de classement et de contrôle. La qualité du résultat dépend donc autant des modèles choisis que de la qualité de l'extraction, des budgets, des seuils et des mécanismes de repli.

---

## 2.1 Le problème : donner une mémoire longue à un modèle

Un modèle de langage ne « se souvient » pas d'une conversation passée. Il reçoit un prompt à chaque appel : instructions, personnage, lorebook, historique récent, éventuellement un résumé. Au-delà d'une certaine longueur, l'historique est tronqué ou résumé ; les détails anciens disparaissent. Augmenter la fenêtre de contexte repousse la limite, mais ne garantit ni la qualité d'attention sur des milliers de messages, ni la présence des bons détails dans les milliards de tokens disponibles, ni un coût acceptable.

Deux familles de solutions existent :

- **énumérer le texte** : résumer au fil de l'eau, ou stocker les messages bruts et les rechercher ;
- **structurer la mémoire** : transformer le chat en fiches réutilisables, puis retrouver les fiches utiles au bon moment.

VectTauri choisit la seconde voie. Il lit le chat par fenêtres avec un LLM, en extrait des **événements** structurés, les stocke dans une base vectorielle et, avant chaque réponse, **récupère** les événements pertinents pour les **injecter** dans le prompt. C'est une variante de **RAG** (*Retrieval-Augmented Generation*, génération augmentée par la recherche), avec une différence importante : le corpus n'est pas un document statique, il est **écrit en continu à partir de la conversation**.

La boucle possède deux versants :

| Versant | Question | Traitements principaux |
|---|---|---|
| **Écriture** (mémoire) | Que faut-il retenir ? | Fenêtrage, prompt d'extraction, appel LLM, validation, embeddings, stockage, mise à jour |
| **Lecture** (rappel) | Que faut-il montrer au modèle maintenant ? | Requête, embedding, recherche vectorielle et lexicale, fusion, reclassement, filtrage, formatage, budget, injection |

Le générateur n'est jamais modifié : il reçoit simplement un prompt enrichi. C'est ce qui rend la mémoire compatible avec de nombreux modèles et fournisseurs.

### 2.1.1 Le RAG dans VectTauri

Le point d'entrée de la lecture est l'intercepteur de génération déclaré par le manifeste (`manifest.json`) et enregistré dans `src/index.js:574-616`. Avant la réponse :

1. les blocs de mémoire du tour précédent sont effacés ; c'est indispensable car le générateur d'hôte conserve les prompts d'extension jusqu'à ce qu'ils soient réécrits (`src/features/eventbase/eventbase-reply.js:112-127`) ;
2. le texte de requête est construit à partir des **derniers messages non système** (réglage `query`, deux par défaut), dans l'ordre inverse, après substitution des macros et nettoyage (`src/features/eventbase/eventbase-reply.js:44-51`) ;
3. la collection active du chat est identifiée ; sans collection utilisable, aucun événement n'est lu ;
4. la recherche EventBase s'exécute, éventuellement routée vers StoryArc ou complétée par Agent Mode ;
5. le choix LoreBase est lancé en parallèle de la recherche ; après celle-ci (et l'attente éventuelle de l'auto-sync avant réponse), le Summarizer, Core Facts et Story State sont lus ; le ghosting s'applique ensuite et les citations exactes sont cherchées après le choix LoreBase (ordre exact en 06 §6.3) ;
6. les résultats sont formatés et placés dans des emplacements de prompt dédiés, avec des balises distinctes (`EVENTBASE_PROMPT_TAG`, `SUMMARIZER_PROMPT_TAG`, `CORE_FACTS_PROMPT_TAG`, `STORY_STATE_PROMPT_TAG`, `EXACT_QUOTES_PROMPT_TAG` dans `src/shared/constants.js:17-32`).

Tous les blocs ne relèvent pas du RAG :

- **EventBase** et **Core Facts** sont des mémoires retrouvées ;
- **Summarizer Injection** est un rappel déterministe des derniers événements, sans recherche ;
- **Story State** est une synthèse de la situation présente ;
- **LoreBase** sélectionne des entrées de lorebook, avec ou sans similarité vectorielle selon le mode ;
- **Exact Quotes** fait de la recherche lexicale et parfois vectorielle dans les messages anciens, sans LLM ;
- **Ghosting** retire des messages du prompt pour économiser des tokens ; ce n'est pas une synthèse.

> **Conséquence pratique.** La qualité de la réponse dépend d'un **ordre de priorité** entre ces blocs. VectTauri consacre une partie importante du code à des budgets, des plafonds et des règles de protection (section 7) parce que ces blocs se disputent la même fenêtre de contexte.

### 2.1.2 Pourquoi ne pas fine-tuner le modèle ?

VectTauri ne modifie pas les poids des modèles. Il n'embarque pas de modèle de langage : il appelle un fournisseur configuré par l'utilisateur (profil de connexion de l'hôte, OpenRouter, vLLM, etc.) et des modèles d'embeddings (locaux ou distants). Aucun pipeline d'entraînement, de fine-tuning ou de distillation n'apparaît dans les dépendances ni dans les modules source.

Ce choix a des avantages : indépendance vis-à-vis du modèle, possibilité de changer de fournisseur, coût d'entrée faible, mémoire modifiable et inspectable. Il a des limites : le modèle n'apprend pas durablement les habitudes de la table, les erreurs d'extraction se répercutent dans le stockage, et la qualité dépend fortement du modèle et du prompt choisis. C'est pourquoi VectTauri expose autant de réglages de modèle et de budget.

---

## 2.2 Les embeddings : transformer un texte en vecteur

### L'idée

Un **modèle d'embedding** prend un texte et produit un vecteur de nombres réels, par exemple 1 024 dimensions. Des textes de sens proche ont des vecteurs proches dans cet espace. On peut alors mesurer une proximité mathématique, généralement la **similarité cosinus** :

\[
\cos(u,v) = \frac{u \cdot v}{\lVert u \rVert \, \lVert v \rVert}
\]

Un score proche de 1 signale des directions proches ; un score proche de 0, une absence de relation ; un score négatif, des directions opposées. Le vecteur ne contient pas le texte : c'est une signature numérique apprise par le modèle d'embedding.

### Dans VectTauri

VectTauri gère plusieurs fournisseurs d'embeddings (`src/features/embedding/providers.js:31-116`) :

- **local dans l'hôte** : Transformers/SillyTavern, souvent sans clé ;
- **serveur local** : Ollama, vLLM, llama.cpp, KoboldCPP ;
- **API distantes** : OpenRouter, compatible OpenAI (« Custom »), Electron Hub conservé pour compatibilité ;
- **profils de connexion** de l'hôte, qui portent URL, modèle et clé.

Chaque fournisseur a une limite de longueur différente. Un texte trop long est découpé en **pièces de recherche** (`src/features/embedding/search-pieces.js`) ; le nombre de pièces est plafonné par `eventbase_max_search_pieces` (4 par défaut, `src/index.js:390`). Les fournisseurs et modèles portent des identités distinctes : changer de modèle change l'espace vectoriel, donc rend les anciens vecteurs incomparables. Le code ne valide pas la dimension avant l'envoi sur la voie plugin : Qdrant refuse et l'erreur est traduite (`src/features/vector-backend/qdrant.js:71-102`) ; le transport intégré, lui, compare avant d'écrire la dimension de la collection et l'homogénéité du lot (`src/features/vector-backend/builtin-qdrant.js:537-556, 855-867`).

Les vecteurs sont utilisés dans plusieurs rôles :

1. **événements** : le texte d'un événement est vectorisé pour la recherche sémantique ;
2. **requête** : le message de l'utilisateur (ou les fragments de recherche) est vectorisé avec le même modèle ;
3. **lore** : les entrées de lorebook sélectionnées ont des vecteurs pour la recherche qui précède Jev au-delà de 100 entrées (`Doc/features/lorebase.md`) ;
4. **citations par formulation proche** : quand les mots exacts du joueur sont introuvables, `Exact Quotes` compare jusqu'à 30 expressions anciennes partageant un mot avec l'expression du joueur, dans une seule requête d'embeddings, et retient la plus proche si son cosinus atteint le seuil `eventbase_quote_similarity` (0,8 par défaut) (`src/features/eventbase/exact-quotes.js:84-100` ; `src/features/eventbase/exact-quotes-core.js:32,355` ; `src/index.js:402`). C'est un usage d'embedding hors de la recherche documentaire classique.

### Ce que l'embedding ne fait pas

Un embedding ne vérifie pas un fait, ne raisonne pas et ne suit pas une consigne. Deux textes peuvent être proches parce qu'ils parlent du même sujet sans que l'événement soit le bon. Inversement, une formulation très différente peut être sémantiquement proche. La similarité est donc un **signal de candidature**, pas une preuve de pertinence. C'est pourquoi VectTauri combine plusieurs signaux et un reclassement.

---

## 2.3 Recherche vectorielle et stockage Qdrant

### L'idée

Un moteur de recherche vectorielle stocke des vecteurs et des métadonnées, puis renvoie les *k* vecteurs les plus proches d'une requête. À grande échelle, il utilise un index **approximatif** (ANN, *Approximate Nearest Neighbors*) pour éviter de comparer la requête à tous les vecteurs. Un index ANN accélère la recherche au prix d'un petit risque de manquer un voisin exact.

VectTauri ne fabrique pas cet index. Il s'appuie sur :

- **Standard** : le stockage vectoriel de l'hôte (Vectra/SillyTavern) via un adaptateur (`src/features/vector-backend/standard.js`) ;
- **Qdrant** : une base vectorielle dédiée, atteinte directement par l'API REST depuis le WebView ou via le shim Similharity (`src/features/vector-backend/qdrant.js`, `builtin-qdrant.js`) ;
- **Similharity** : un contrat HTTP local `/api/plugins/similharity/*` reproduit dans le WebView.

Qdrant crée des collections avec une distance **cosinus** et la dimension du modèle d'embedding (`src/features/vector-backend/builtin-qdrant.js:555`). Le code n'expose pas les paramètres fins de l'index (type HNSW, `m`, `ef_construct`) : il laisse Qdrant appliquer ses valeurs par défaut. Les **métadonnées** (type d'événement, importance, personnage, position dans le chat, etc.) sont stockées avec le vecteur ; elles servent aux filtres et au reclassement.

Le projet distingue trois chemins de recherche, notés A1, A2 et A3 :

| Chemin | Backend | Ce qui est envoyé au moteur | Ce qui est calculé localement |
|---|---|---|---|
| **A1** | Standard | Vecteurs des meilleurs candidats | BM25 sur les candidats, puis re-rank |
| **A2** | Standard | Vecteurs des meilleurs candidats | Recherche lexicale et fusion hybride client, puis re-rank |
| **A3** | Qdrant | Vecteur dense + vecteur sparse BM25, filtres | Fusion native Qdrant, puis re-rank JS (ou natif optionnel) |

### Les trois questions à se poser sur une recherche vectorielle

1. **Quel modèle a produit le vecteur ?** Un vecteur de 1 024 dimensions d'un modèle n'est pas comparable à celui d'un autre modèle, même à dimension égale. VectTauri marque les collections et vérifie la cohérence de dimension.
2. **Quels filtres sont appliqués ?** Une collection peut être verrouillée sur un chat, limitée à un compte, ou contenir des archives. Le filtrage intervient avant ou pendant la recherche.
3. **Quel est le *top-k* et son sur-échantillonnage ?** Demander 10 résultats ne signifie pas que 10 candidats ont été examinés : les chemins hybrides lisent un ensemble plus large, puis réordonnent.

---

## 2.4 BM25 : retrouver les mots exacts

### L'idée

La recherche vectorielle est bonne pour le sens, moins fiable pour un nom rare, un chiffre ou une formulation exacte. **BM25** (*Best Matching 25*) est une famille de fonctions de classement lexical issues de la recherche d'information. Elle note un document en fonction :

- de la **fréquence des termes** de la requête dans le document, avec saturation : répéter un mot 20 fois n'apporte pas 20 fois plus ;
- de la **rareté** du terme dans le corpus (IDF) : un mot présent partout discrime moins qu'un nom rare ;
- de la **longueur** du document, normalisée par `b` : sans cela, les longs textes seraient favorisés ;
- du paramètre `k1`, qui contrôle la vitesse de saturation.

L'implémentation de VectTauri est une variante **BM25+ enrichie**, documentée dans `src/features/keyword-search/bm25-scorer.js:1-14` :

- fréquence de terme sous-linéaire `log(1 + tf)` ;
- lissage IDF de type BM25+ (`delta = 0,5`) ;
- bonus de couverture proportionnel à la part des termes de la requête présents, jusqu'à +10 % (`src/features/keyword-search/bm25-scorer.js:717-722`) ;
- boost de champs optionnel (titre et tags ×4) ;
- racinisation (stemming) et filtrage de mots vides ;
- tokenisation adaptée au chinois, au japonais et au coréen, avec modes `intl`, `jieba`, `jieba_tw` et segments CJK.

Les valeurs par défaut sont `k1 = 1,5`, `b = 0,75`, `delta = 0,5`. La requête est construite par `src/features/keyword-search/query-keyword-extractor.js` à partir du dernier message utilisateur et de ses mots-clés.

### Pourquoi deux signaux plutôt qu'un

| Requête | Signal vectoriel | Signal BM25 |
|---|---|---|
| « J'ai faim » → « allons déjeuner » | Fort | Faible (aucun mot commun) |
| « Astarion » | Moyen | Très fort si le nom est rare |
| « 2 000 pièces d'or » | Incertain | Fort sur le chiffre |
| « le garde de la porte » | Bon sur le sens général | Bon sur les mots exacts |

Aucun des deux signaux n'est suffisant. VectTauri les combine.

### Où le corpus importe

Sur les chemins A1 et A2, BM25 ne voit que les **candidats vectoriels** ; sur Qdrant, le vecteur *sparse* est indexé sur toute la collection. La différence est majeure : un mot rare enfoui dans un événement que la recherche vectorielle n'a pas remonté peut être trouvé sur Qdrant, mais pas sur Standard. Le réglage `bm25_use_corpus_idf` permet de calculer l'IDF sur tout le corpus plutôt que sur les seuls candidats, mais **cela ne change pas l'ensemble des candidats** : c'est un gain de qualité de classement, pas un gain de rappel. Le README le dit explicitement ; le code le confirme dans `Doc/technical/hybrid-backend-comparison.md` et `src/features/vector-backend/hybrid-search.js`.

---

## 2.5 Recherche hybride et fusion RRF

### L'idée

Une recherche hybride produit deux listes classées — une liste vectorielle et une liste lexicale — puis les fusionne. La méthode la plus courante est **RRF** (*Reciprocal Rank Fusion*) :

\[
\mathrm{RRF}(d) = \sum_{r \in R} \frac{1}{k + \mathrm{rank}_r(d)}
\]

où `rank_r(d)` est le rang du document `d` dans la liste `r`, et `k` une constante qui amortit l'effet des premiers rangs. RRF ne compare pas les scores bruts, hétérogènes d'un moteur à l'autre ; elle compare les **rangs**. Un document bien classé dans les deux listes monte mécaniquement.

### Implémentation dans VectTauri

- **Standard** : fusion côté navigateur (`src/features/vector-backend/hybrid-search.js:278-370`), avec un `k` par défaut de **60** (`DEFAULT_RRF_K`, ligne 28) et un mécanisme de bonus lorsqu'un résultat est présent dans les deux signaux (`dualSignalBonus`). Une fusion pondérée (`weighted`) existe aussi.
- **Qdrant** : le moteur fait la fusion native (`RRF_QUERY = { fusion: 'rrf' }`, `src/features/vector-backend/builtin-qdrant.js:131-133`) à partir de deux recherches préalables, dense et sparse. Dans le transport intégré, un commentaire du code indique que la constante RRF reste celle de Qdrant (**2**), différente du `k = 60` local ; la voie plugin transmet en revanche `rrfK` et laisse le serveur décider (`src/features/vector-backend/qdrant.js:1222-1226`).
- **Conséquence** : les scores RRF locaux et natifs ne sont pas directement comparables. C'est une raison du réglage prudent de `Re-rank in Qdrant` (désactivé par défaut) : la formule native n'a pas les mêmes poids que le re-rank JS.

### Le vecteur sparse

À partir de Qdrant, chaque événement possède aussi un **vecteur sparse** : une représentation creuse (la plupart des dimensions valent zéro) encodant les termes et leur poids BM25. Le schéma Qdrant le nomme `text_sparse` et utilise un modificateur `idf` (`src/features/vector-backend/builtin-qdrant.js:547-556`). Ce vecteur permet une recherche lexicale native sur toute la collection. Les collections créées avant l'ajout de ce vecteur doivent être recréées ; le code refuse l'écriture avec un message explicite plutôt que de corrompre l'index.

---

## 2.6 Le reclassement : une formule, pas un modèle neural

### L'idée

Un **reranker** est un composant qui reclasse les candidats d'une première recherche. Dans les architectures RAG classiques, il s'agit souvent d'un **cross-encoder** neuronal qui note conjointement la requête et le document. VectTauri **n'utilise pas de cross-encoder neural** : son re-rank par défaut est une **formule pondérée déterministe**, calculée localement.

### La formule

Les poids par défaut (`src/features/eventbase/eventbase-retrieval.js:44-49`) sont :

| Composante | Poids par défaut | Ce qu'elle mesure |
|---|---:|---|
| Similarité cosinus | 0,55 | Proximité sémantique du vecteur |
| Importance | 0,20 | Note 1–10 attribuée par le modèle à l'extraction |
| Persistance | 0,15 | `should_persist` : l'événement a une importance durable |
| Récence | 0,10 | Décroissance exponentielle depuis la fin de la fenêtre source |

Les poids sont normalisés pour que leur somme fasse 1 (`_normalizeWeights`, lignes 137-146). La récence vaut :

\[
\mathrm{recency} = 0{,}5^{\frac{\max(0, age)}{halfLife}},\quad halfLife = \max(40,\, 0{,}2 \times longueurDuChat)
\]

Ce choix est pédagogiquement important : dans un chat de 2 000 messages, la demi-vie est de 400 messages, ce qui laisse une chance aux événements fondateurs ; dans un chat court, elle plancher à 40 messages (`_recencyBonus`, lignes 121-133).

À cela s'ajoutent :

- un **bonus d'ancre** (0,20 par défaut) lorsque les mots-clés de l'événement apparaissent dans le dernier message (`_anchorBoostFor`, lignes 169-173), borné à 0,5 par `_resolveAnchorBoostAmount` (lignes 152-155) ;
- un **bonus de duo** dans les scènes en tête-à-tête, via le budget de scène (`scene-budget`) ;
- une **décote d'âge** pour les souvenirs lointains, modestes et peu pertinents (`memoryDiscount`, `src/features/eventbase/memory-tiers.js:34-42`) ;
- une **diversification par type** : quand un type d'événement a déjà pris des places, les candidats suivants du même type voient leur score diminuer (`pickVariedEvents`, `src/features/eventbase/event-variety-core.js:35-63`). Ce mécanisme n'est pas de la MMR (Maximum Marginal Relevance) ; c'est une simple pénalité par type.

Le re-rank natif de Qdrant (formule `formula` nécessitant Qdrant ≥ 1.13) est une option, désactivée par défaut. Il peut accélérer et déporter le calcul côté serveur, mais le code et la documentation signifient explicitement qu'il ne classe pas comme le JS à poids égaux (`src/features/vector-backend/builtin-qdrant.js:1469-1481` ; `Doc/technical/hybrid-backend-comparison.md:151-153`). Le chemin JS reste la référence.

### Déduplication et variété

Avant/après le re-rank, VectTauri élimine les doublons :

- **par identité** (même événement, même hash) ;
- **par contenu** : recouvrement de personnages (Jaccard), écart entre fenêtres et, en option, similarité cosinus des vecteurs stockés (`_characterOverlap` et `isDuplicateEvent` dans `eventbase-retrieval.js`) ;
- **par visibilité** : un événement déjà couvert par les messages présents dans le contexte est filtré si l'option de déduplication contextuelle est active.

L'idée est d'éviter de payer des tokens pour répéter ce que le modèle voit déjà, tout en conservant les nuances (un second événement promesse n'annule pas la première promesse : le code ne fusionne que les copies verbatim non critiques, `consolidateMemories` dans `memory-tiers.js:65-78`).

### Ce que « re-rank » veut dire ici

Dans VectTauri, « re-rank » couvre trois réalités distinctes :

1. le classement final par la formule pondérée (cas par défaut) ;
2. le classement natif par la formule Qdrant (`Re-rank in Qdrant`, optionnel) ;
3. le reclassement lexical BM25 des candidats (A1), ou la fusion hybride (A2/A3).

Il ne faut donc pas lire « re-rank » comme « second passage par un modèle de langage » : **aucun appel LLM n'est fait pour reclasser** dans le chemin ordinaire. Les appels LLM de sélection concernent LoreBase, Entity-Lore, Living Lore et StoryArc, pas le re-rank EventBase.

---

## 2.7 Extraction structurée par LLM : fabriquer des événements

### L'idée

L'**extraction d'information** consiste à transformer un texte non structuré en champs structurés. Ici, un LLM lit une fenêtre de messages et répond avec zéro, un ou plusieurs **événements** au format JSON. Chaque événement est une unité de mémoire : type, importance, résumé, date, cause, résultat, personnages, lieux, objets, concepts, mots-clés, fils ouverts, etc.

Le schéma courant est le **1.7** (`EVENTBASE_SCHEMA_VERSION = 1.7`, `src/features/eventbase/eventbase-schema.js:60`). Le vocabulaire des types est contrôlé (18 valeurs, dont `combat`, `revelation`, `promise_or_oath`, `betrayal`, `death`, etc., lignes 27-46). Les champs optionnels ont été ajoutés progressivement :

- 1.4 : `sub_tags` et retrait de `factions` (`eventbase-schema.js:48-54`) ; `concepts` est présenté par le README comme ajouté en 1.4 (`README.md:73`) ;
- 1.5 : `informed_characters`, `resolved_threads` ;
- 1.6 : `state_basis` (`observed`, `belief`, `report`) ;
- 1.7 : `updates`, l'identifiant d'un événement stocké que le nouvel événement modifie.

### Pourquoi des événements et pas des résumés

Un résumé unique par réponse mélange les actions importantes et le bruit, et perd la structure (qui, où, quoi, cause, conséquence). Un événement atomique permet :

- de trouver une scène par ses personnages, un lieu ou un objet ;
- d'écarter les scènes sans importance ;
- d'injecter seulement l'événement utile, avec ses champs ;
- de comparer un événement à un autre pour détecter une information périmée ;
- de garder la trace de la fenêtre d'origine.

Le prompt intégré demande au modèle de **ne rien inventer**, de ne créer un événement que si la scène en contient un, et de laisser `concepts`, `sub_tags`, etc. selon les options actives. Le prompt est localisé en plusieurs langues (`src/features/eventbase/prompts-i18n.js`) et peut être remplacé par un prompt personnalisé. Les réglages par défaut sont une température de 0,2, un maximum de 2 048 tokens de sortie et 3 événements par fenêtre (`src/index.js:329-386`).

### Le format de sortie et sa validation

L'extraction n'utilise pas systématiquement le mode JSON natif des fournisseurs. Le code de l'extracteur indique pourquoi : demander `response_format=json_object` forcerait un objet alors qu'une réponse valide peut être un **tableau**, et certains fournisseurs ne transmettent pas ce paramètre (`src/features/eventbase/eventbase-extractor.js:172-176`). Le prompt demande donc un JSON, et un parseur tolérant extrait les objets ; les champs sont ensuite normalisés et validés (liste de types autorisée, importance bornée, chaînes nettoyées, dates parsées, champs optionnels acceptés sous conditions). Un JSON illisible ou tronqué est traité comme un échec de fenêtre, avec reprise possible.

Agent Mode et certains autres appels demandent en revanche explicitement `responseFormat: { type: 'json_object' }` (`src/features/eventbase/agentic-retrieval.js:910`) ; la stratégie dépend donc du consommateur.

### L'extraction consciente de la mémoire

Quand l'option est active, le prompt d'extraction reçoit aussi une courte liste `M1…M6` d'événements déjà stockés : les plus récents et les plus proches. Le modèle peut alors :

- **sauter** un événement déjà connu par `{"known": "M1"}` ;
- **lier** un nouvel événement à un ancien par `"updates": "M1"`.

Ce mécanisme ne supprime rien : les liens servent au rappel, où le remplaçant est tiré à côté de l'ancien, marqué `superseded_by`. Il transforme une extraction « en aveugle » en extraction **consciente de l'historique**. C'est aussi une source de risque : un modèle peut mal identifier un doublon ou un lien ; les tests et les messages de la console sont donc importants.

Le coût doit être décrit avec précision : la mémoire consciente n'ajoute **aucun appel LLM d'extraction supplémentaire**, mais elle n'est pas gratuite. Avant chaque fenêtre, `readMemoryNeighbors` lit les événements récents par position et lance une recherche de similarité sur les messages de la fenêtre, avec un embedding de requête par pièce de recherche et un délai total de 3 secondes (`src/features/eventbase/eventbase-memory-neighbors.js:18-20, 56-70, 91-119`). Selon les fournisseurs, cela ajoute des appels d'embedding et des lectures de stockage. La formulation « aucun appel modèle en plus » du README est donc à comprendre comme « aucun appel LLM d'extraction en plus » ; elle masque le coût d'embedding. La section 5 détaille ce point.

### Ce que le LLM apporte et ce qu'il n'apporte pas

Le LLM apporte la **compréhension du langage** : reconnaître un événement implicite, distinguer un fait d'une croyance, résumer sans perdre l'essentiel. Il n'apporte pas de garantie de vérité : il peut fusionner deux événements, inventer une cause ou mal résoudre un alias. D'où les garde-fous : schéma contrôlé, validation, valeurs par défaut, `state_basis`, conservation de l'ancien événement, possibilité d'éditer/supprimer, et messages d'avertissement. Le système est conçu pour **une mémoire révisable**, pas pour une base de vérité infaillible.

---

## 2.8 Résumer, sélectionner, réécrire, retirer : ne pas confondre

Le mot « mémoire » recouvre plusieurs opérations. VectTauri emploie plusieurs techniques qu'il faut distinguer pour comprendre coûts et risques.

| Opération | Qui agit ? | Ce qui est produit | LLM ? | Où ? |
|---|---|---|---|---|
| **Extraction** | LLM | Événements structurés | Oui | EventBase |
| **Rappel sémantique** | Recherche + re-rank | Sélection d'événements | Non (sauf Agent Mode/StoryArc) | EventBase retrieval |
| **Summarizer Injection** | Code | Les N derniers événements, sans recherche | Non | AutoSync |
| **Story State** | LLM | Note courte sur la situation présente | Oui | VectTauri |
| **LoreBase** | Jev ou LLM | Entrées de lorebook à envoyer | Oui | LoreBase |
| **Entity-Lore** | LLM | Fiches de personnages | Oui | Entity-Lore |
| **Living Lore** | Jev + LLM | Corrections ciblées d'entrées existantes | Oui | Living Lore |
| **Ghosting** | Code | Retrait des messages déjà lus du prompt | Non | AutoSync/EventBase |
| **StoryArc** | LLM | Liens entre événements, fil narratif, routage | Oui | StoryArc |

### Summarizer Injection n'est pas un résumé

Malgré son nom, **Summarizer Injection** n'appelle aucun modèle pour résumer : elle injecte les **N derniers événements** (15 par défaut) tels quels, dans l'ordre chronologique, indépendamment de la recherche sémantique (`src/features/eventbase/summarizer-injection.js:1-13`). C'est une mémoire récente déterministe. Le nom vient de l'histoire du projet.

En revanche, **Ghosting** retire du prompt les messages anciens qu'EventBase a déjà lus ; les événements extraits sont censés les remplacer. Le chat lui-même n'est jamais modifié. Si les événements sont pauvres, le retrait peut appauvrir le contexte : c'est pourquoi l'option est désactivée par défaut et exige Summarizer Injection (`src/features/eventbase/summarizer-injection.js:149-154`).

### Story State est une synthèse de la situation présente

**Story State** est une note courte (2 000 caractères par défaut) qui décrit où et quand on est, qui est présent, les objectifs et les fils ouverts. Elle est mise à jour par le modèle d'EventBase tous les N runs, ou à la demande, et injectée à chaque réponse (`src/features/vecttauri/story-state.js`, `story-state-prompts.js:75`). C'est une **synthèse temporelle** : elle ne remplace pas les événements passés, elle donne un instantané du présent. Elle est désactivée par défaut, peut être verrouillée, et dispose d'une annulation et d'un retour arrière.

### LoreBase choisit ; Entity-Lore et Living Lore écrivent

- **LoreBase** ne réécrit pas les entrées : il choisit celles à envoyer. Selon le mode, le choix est fait par **Jev** (modèle de décision), par le modèle LoreBase en **High Accuracy**, ou par Jev en deux passes (Accurate and Fast). Le modèle LoreBase sert aussi, séparément, à générer les **clés et descriptions** d'une entrée (une fois).
- **Jev** est un modèle de décision : on lui pose des questions fermées (« la prochaine réponse a-t-elle besoin de cette entrée ? ») et il renvoie une probabilité de « oui » par question. Les entrées au-dessus de **0,25** sont retenues, puis le budget de lore tranche (`src/features/lorebase/lorebase-jev-core.js:1-18`, 84-118). Ce n'est pas un modèle génératif généraliste ; c'est un classifieur binaire appliqué à chaque entrée.
- **Entity-Lore** rédige des fiches de personnages à partir des événements, avec un contrôle préalable des noms (`Doc/features/entity-lore.md`).
- **Living Lore** compare une entrée existante aux nouveaux événements et produit des **édits ciblés** (`find`/`replace`) ; il ne réécrit pas tout le texte. Les faits incertains, les rumeurs et les détails éphémères doivent être écartés (`src/features/living-lore/living-lore-prompts.js:10-35`).

### Pourquoi cette distinction est essentielle

Chaque opération a un coût et un risque différents :

- une **extraction** ajoute de la mémoire ; une **sélection** n'ajoute rien mais coûte un appel et peut omettre ;
- une **réécriture** modifie durablement une entrée ; elle demande des mécanismes de preuve, de verrouillage, d'annulation et de retour arrière ;
- un **retrait** (ghosting) économise des tokens mais peut supprimer un contexte dont le modèle avait besoin ;
- une **synthèse** (Story State) peut dériver si elle est mise à jour sur des événements erronés ; d'où les empreintes de messages et le contrôle de compatibilité.

---

## 2.9 Agent Mode et StoryArc : planifier la recherche

### Agent Mode : un planificateur, pas un agent autonome

Agent Mode ajoute un **appel LLM de planification** avant la recherche ordinaire (`src/features/eventbase/agentic-retrieval.js:10-23`). Le planificateur lit les derniers tours du chat et écrit de 1 à 6 requêtes complémentaires (cause, conséquence, personnes, lieux). Ces requêtes sont envoyées en parallèle, chacune avec son embedding et ses recherches ; les résultats ajoutent **jusqu'à 5 événements** à ceux de la recherche de base. Le plancher est la recherche ordinaire : en cas d'échec, de délai dépassé ou de sortie invalide, le tour continue avec elle seule (`agentic-retrieval.js:397-445`).

C'est une forme simple de **planification de requêtes** et de **fan-out**. Ce n'est pas un agent au sens d'une boucle autonome : il n'y a ni itération plan→observation→replan, ni choix d'outils multiples. Un seul appel de planification, puis des recherches parallèles. Agent Mode exige Qdrant et ne s'exécute pas quand StoryArc est actif.

### StoryArc : router, lier, remonter le fil

StoryArc répond aux questions sur le passé. Il comporte plusieurs usages de LLM :

- un **routeur** détermine si le message est une question sur l'histoire passée, une question sur le passé récent ou un tour ordinaire ; il choisit un « shape » (question sur un événement, sur une personne, première/dernière fois, etc.) ;
- un **modèle de liens** relie les événements entre eux (causes, suites, fils) et peut découper un bloc trop long ;
- le **fil narratif** est ensuite parcouru chronologiquement pour constituer un bloc d'événements, plutôt qu'une simple recherche par similarité.

L'ordre est décrit par `STORY_ROUTE_RULE` (`src/features/eventbase/story-arc-core.js:83-100`) et le routeur par `STORY_ROUTER_PROMPT` (ligne 172). Le routeur peut aussi échouer ou renvoyer un « shape » inconnu : dans ce cas, le tour revient à la recherche ordinaire (`router-unusable`). StoryArc nécessite Qdrant ; les liens et le routage sont des appels LLM payants, distincts de ceux de l'extraction.

### Le mot « agent »

Le manifeste de l'extension et l'interface emploient « Agent Mode » et « Agent TauriTavern » (pour les outils mémoire exposés à l'agent natif de l'hôte). Ce sont deux notions différentes :

- **Agent Mode** (VectTauri) : un planificateur de requêtes, intégré au rappel EventBase ;
- **outils agent** : deux fonctions en lecture seule (`search_memory`, `where_were_we`) que l'agent natif de TauriTavern peut appeler ; elles n'écrivent rien et ne font pas de planification autonome.

Aucun des deux n'est un système multi-agents autonome. Le terme « agent » désigne ici une **capacité planifiée** ou une **interface d'outils**, pas un LLM qui décide seul d'enchaîner des actions.

---

## 2.10 Évaluer : métriques de rappel et juge LLM

### Recall Lab : mesurer la récupération

**Recall Lab** est un banc d'essai local : l'utilisateur fournit des questions et les identifiants d'événements attendus, puis la récupération EventBase d'une réponse est exécutée en mode simulation, sans injection dans le prompt et sans écriture (`Doc/features/recall-lab.md`). Elle n'applique ni profil de mémoire, ni budget de scène, ni finalize partagé, ni bonus de paire — voir 06 §6.19. Il calcule notamment :

- **Recall@K** : part des événements attendus présents dans les K premiers résultats injectés ;
- **MRR** : inverse du rang du premier événement attendu ;
- **nDCG@K** : qualité de l'ordre des résultats attendus ;
- **contamination** : événements interdits injectés ;
- **fausse supersession** : événements périmés injectés sans leur remplaçant ;
- **bytes** : taille du bloc, pour mesurer le coût en contexte.

Le principe est celui d'un **test de récupération** : on vérifie que le bon souvenir est là et bien placé, indépendamment de la qualité littéraire de la réponse générée. Le labo n'appelle pas de LLM pour extraire ni pour juger ; en revanche, les embeddings des questions peuvent être facturés. Les runs historiques (19-20/12/2026) sont documentés dans `Doc/formation/` ; ils ne mesurent ni l'extraction ni la génération, et la ligne de base A n'était pas constante entre les runs. Le rapport ne les reproduit pas.

### Le juge LLM du banc LoreBase

Le **banc LoreBase** (LoreBase bench) demande à un **juge LLM** de relire une scène et les entrées candidates, puis de dire pour chacune si la prochaine réponse en avait besoin. Les verdicts sont des **propositions** que l'utilisateur vérifie ; le juge n'écrit rien dans le lorebook (`src/features/lorebase/lorebase-bench-judge-core.js:1-33`). Les métriques incluent précision, rappel et **F2** (rappel pondéré deux fois plus que la précision), définis dans `src/features/lorebase/lorebase-bench-core.js:269-313`.

Ce dispositif illustre le motif **LLM-as-a-judge**, avec ses limites :

- le juge peut partager les biais du modèle évalué, surtout s'il s'agit du même modèle (le code indique que le juge est le modèle LoreBase, utilisé aussi en High Accuracy) ;
- les labels sont subjectifs et dépendent de la scène ;
- les résultats servent à **comparer des réglages**, pas à certifier une qualité absolue.

### Pourquoi ces deux outils sont importants

Sans mesure, les réglages de mémoire sont de l'intuition : augmenter le top-k améliore le rappel mais ajoute du bruit et des tokens ; changer de re-rank peut améliorer un jeu de questions et en dégrader un autre. Recall Lab et le banc LoreBase sont les deux endroits où le projet transforme ces arbitrages en chiffres. Leur limite commune est la représentativité des questions et des scènes : un score élevé sur un jeu construit pour la démonstration ne garantit pas le comportement sur une campagne réelle.

---

## 2.11 Fiabilité, budgets, cache et files d'attente

Un système de mémoire fondé sur des appels réseau et des modèles probabilistes doit tenir compte des pannes, des délais et des coûts. VectTauri applique plusieurs motifs d'ingénierie :

| Motif | Rôle | Où |
|---|---|---|
| **Budget de contexte** | Répartir la fenêtre entre événements, lore, pins, Story State, citations | `src/shared/scene-budget-core.js`, `src/shared/context-report.js` |
| **Budgets adaptatifs** | 15 % de la fenêtre hôte (partagé), ou cible adaptative de 8 % plafonnée à 3 500 tokens pour le seul bloc EventBase | `src/shared/context-report.js:150-170` |
| **Délais par étape** | Une lenteur ne bloque pas toute la réponse | `src/shared/timed-run.js`, `eventbase-reply.js` |
| **Annulation** | Stop annule les requêtes en cours de l'étape | `src/shared/timed-run.js`, signaux |
| **File par connexion** | Ordonner les appels et respecter le débit | `src/features/llm-provider/model-call-queue.js` |
| **Cache d'embeddings** | Éviter de recalculer le même texte ; LRU de 256 entrées | `src/features/vector-backend/embedding-cache.js:37-38` |
| **Réutilisation de recherche** | Un swipe/regenerate réutilise la recherche précédente si rien n'a changé | `src/shared/eventbase-search-reuse.js`, `eventbase-workflow.js` |
| **Réutilisation de pick LoreBase** | Un swipe réutilise le choix précédent | `src/features/lorebase/lorebase-reply.js` |
| **Repli dégradé** | Une panne de planner, de Jev ou de retrieval laisse la réponse partir | `src/features/eventbase/agentic-retrieval.js`, `eventbase-reply.js` |
| **Validation et plafonds** | Refuser une sortie tronquée, un modèle invalide ou un budget dépassé | `llm-provider-call.js`, `eventbase-extractor.js` |
| **Télémétrie locale** | Compteurs d'appels, de tokens et de cache, sans service distant | `src/features/llm-provider/llm-call-report.js` |

Les budgets sont comptés en **octets UTF-8** (environ trois octets par token en anglais et davantage en CJK). Les blocs ont des **minima protégés** : en cas de dépassement, le premier résultat, la première entrée de lore ou le premier événement de StoryArc peut être conservé au-delà du plafond, avec un signalement. C'est un choix de sécurité fonctionnelle : mieux vaut dépasser légèrement le budget que perdre le souvenir le plus pertinent. Les dépassements sont journalisés et visibles dans les diagnostics.

Les délais et les pannes produisent des **replis** : auto-sync arrêté avant la réponse, planner ignoré, sélection LoreBase retardée, etc. Le principe est qu'aucune étape de mémoire ne doit **empêcher la génération** ; en revanche, ces replis peuvent faire manquer une information, et les toasts de diagnostic servent précisément à les rendre visibles.

---

## 2.12 Confidentialité et sécurité des données d'IA

VectTauri envoie à des fournisseurs configurés :

- des messages du chat et des fenêtres de messages pour l'extraction ;
- des textes de requête et des fragments de messages pour les embeddings ;
- des scènes et des entrées de lorebook pour LoreBase/Entity-Lore/Living Lore ;
- des scènes et des événements pour le routeur et les liens StoryArc ;
- des messages pour Story State.

Le choix d'un fournisseur local (Ollama, vLLM, llama.cpp, KoboldCPP, Transformers) permet de garder ces données sur la machine ; un fournisseur distant les reçoit selon ses propres conditions d'utilisation. **Le code ne peut pas garantir ce que le fournisseur fait des données.** VectTauri n'ajoute pas de télémétrie : aucune bibliothèque d'analytique ou de rapport d'erreur distante n'a été trouvée dans `src/` lors de cet audit.

Trois mécanismes limitent les fuites accidentelles :

1. **les clés API** ne sont pas des réglages ordinaires ; elles vivent dans les emplacements de secrets de l'hôte et, sous TauriTavern, dans une copie locale du store d'extension pour le transport intégré (`src/features/vector-backend/builtin-credentials.js:14-29, 59-68`) ; aucun chiffrement de cette copie n'apparaît dans le dépôt (voir section 9) ;
2. **les événements stockés sont traités comme non fiables** : les macros et balises susceptibles de forger un bloc mémoire sont neutralisées avant injection (`src/shared/eventbase-injection-core.js:1-22, 86-108`) ;
3. **les écritures d'autres extensions** via l'API publique sont soumises à l'accord de l'utilisateur, sauf désactivation explicite (`Suppress all warnings`).

Ces protections ne constituent pas une barrière contre une injection de prompt sophistiquée ni contre un fournisseur malveillant. Elles s'appliquent au **formatage des blocs mémoire au moment de la réponse** ; elles ne constituent pas un filtre sémantique général. En particulier, les fenêtres de chat et les événements voisins sont envoyés au modèle d'extraction, et les scènes et entrées de lorebook sont envoyées aux modèles de sélection et de rédaction, sans détection d'instructions malveillantes dans ces contenus (`src/features/eventbase/eventbase-extractor.js:532-579`, `src/features/eventbase/eventbase-memory-neighbors.js:45-53`). Le rapport les présente donc comme des **réductions de risque ciblées**, pas comme une garantie.

---

## 2.13 Ce que VectTauri n'utilise pas (et les confusions à éviter)

| Idée reçue | Réalité |
|---|---|
| « VectTauri fine-tune un modèle sur la campagne » | Non. Aucun entraînement ; la mémoire est un stockage externe récupéré et injecté. |
| « Le re-rank est un cross-encoder neural » | Non. C'est une formule pondérée déterministe ; un re-rank natif Qdrant optionnel utilise une formule, pas un modèle neural. |
| « Agent Mode est un agent autonome qui enchaîne des outils » | Non. Un planificateur produit des requêtes, exécutées en parallèle ; repli sur la recherche ordinaire. |
| « Summarizer Injection résume la conversation » | Non. Elle injecte les N derniers événements tels quels. C'est Story State qui produit une synthèse, et d'autres modules qui réécrivent des fiches. |
| « BM25 est utilisé sur toute la collection dans tous les modes » | Seulement sur Qdrant (vecteur sparse). En Standard, BM25 s'applique aux candidats vectoriels. |
| « Les scores de similarité prouvent que le souvenir est vrai » | Non. La similarité mesure une proximité de représentation ; la vérité factuelle dépend de l'extraction et de la source. |
| « Le LLM juge les souvenirs en production » | Non. Le juge LLM sert au banc LoreBase ; Recall Lab mesure la récupération sans juge LLM. |
| « Les vecteurs sont les souvenirs » | Non. Les vecteurs sont des index ; le texte et les métadonnées stockés restent la mémoire exploitable. |

Il n'y a pas non plus de génération d'images, de modèle multimodal, de graphe de connaissances appris par réseau de neurones, ni de quantification de modèle dans le code de l'extension. Le graphe StoryArc est un graphe de liens produit par LLM et manipulé par du code classique.

---

## 2.14 Tableau de synthèse : concept, rôle, implémentation

| # | Concept | Rôle dans VectTauri | Implémentation principale | Appel LLM ? |
|---|---|---|---|---|
| 1 | RAG / mémoire externe | Injecter les souvenirs utiles avant la réponse | `src/index.js:574-616`, `eventbase-reply.js` | Non (sauf modules spécialisés) |
| 2 | Embeddings denses | Représenter texte et requête | `embedding/providers.js`, `embedding/query-embedding.js` | Non (modèle d'embedding) |
| 3 | Similarité cosinus | Mesurer la proximité sémantique | `builtin-qdrant.js:555`, `eventbase-search.js` | Non |
| 4 | Recherche vectorielle / ANN | Retrouver les candidats sémantiques | `vector-backend/standard.js`, `qdrant.js` | Non |
| 5 | BM25+ | Retrouver les mots exacts, les noms rares | `keyword-search/bm25-scorer.js` | Non |
| 6 | Vecteur sparse | Index lexical natif Qdrant | `vector-backend/sparse-vector-encoder.js`, `builtin-qdrant.js:547-556` | Non |
| 7 | Fusion hybride / RRF | Combiner sens et mots | `vector-backend/hybrid-search.js:278-370` | Non |
| 8 | Re-rank pondéré | Affiner l'ordre par importance, persistance, récence | `eventbase-retrieval.js:44-192` | Non |
| 9 | Diversification | Éviter qu'un type d'événement occupe toutes les places | `event-variety-core.js:35-63` | Non |
| 10 | Extraction structurée | Fabriquer des événements JSON | `eventbase-schema.js`, `eventbase-extractor.js`, `prompts-i18n.js` | **Oui** |
| 11 | Extraction consciente de la mémoire | Éviter les doublons, lier les mises à jour | `eventbase-memory-neighbors.js`, `updates` | **Oui** (dans le même appel) |
| 12 | Planification de requêtes | Chercher sous plusieurs angles | `agentic-retrieval.js:10-23`, 425-445 | **Oui** |
| 13 | Routage narratif | Choisir le chemin de récupération d'une question passée | `story-arc-core.js`, `story-arc-retrieval.js` | **Oui** |
| 14 | Liaison d'événements | Construire les fils et la chronologie | `story-arc-links.js`, `story-arc-links-core.js` | **Oui** |
| 15 | Synthèse d'état | Décrire la situation présente | `vecttauri/story-state.js`, `story-state-prompts.js` | **Oui** |
| 16 | Sélection de lore (Jev) | Noter chaque entrée par probabilité d'utilité | `lorebase/lorebase-jev-core.js` | **Oui** (modèle de décision externe) |
| 17 | Sélection de lore (LLM) | Choisir des entrées en High Accuracy | `lorebase/lorebase-pick-core.js` | **Oui** |
| 18 | Rédaction de fiches | Créer/mettre à jour des entrées | `entity-lore/`, `lorebase/`, `living-lore/` | **Oui** |
| 19 | Édition ciblée | Corriger une entrée avec preuves | `living-lore/living-lore-prompts.js` | **Oui** |
| 20 | LLM-as-a-judge | Proposer des labels pour le banc LoreBase | `lorebase/lorebase-bench-judge-core.js` | **Oui** (évaluation) |
| 21 | Mesure de récupération | Recall@K, MRR, nDCG, contamination | `recall-lab/recall-lab-core.js` | Non (embeddings facturables) |
| 22 | Budgets et repli | Tenir dans le contexte et ne pas bloquer la réponse | `src/shared/timed-run.js`, `context-report.js`, `retrieval-budget.js` | Non |
| 23 | Cache et files | Réduire coûts, latence et débit | `embedding-cache.js`, `model-call-queue.js` | Non |
| 24 | Défense des blocs mémoire | Neutraliser macros et balises dans les événements | `src/shared/eventbase-injection-core.js` | Non |
| 25 | Citations exactes / Quote similar wording | Retrouver les mots du message dans les vieux messages, puis des formulations proches par embedding | `eventbase/exact-quotes.js` | Non (embedding optionnel) |
| 26 | Enrichissements déterministes | Tiers de mémoire, consolidation, indices d'état/présence, fils et dates | `eventbase/memory-tiers.js`, `eventbase/eventbase-retrieval.js` | Non (heuristiques) |

**À retenir.** Les concepts d'IA de VectTauri ne se réduisent pas aux appels LLM. Le socle est une **chaîne de récupération hybride** (vecteurs + BM25 + RRF + re-rank), alimentée par une **extraction structurée**. Les LLM interviennent à des endroits ciblés : fabriquer la mémoire, la mettre à jour, planifier certaines recherches, router les questions narratives et écrire ou choisir du lore. L'architecture est modulaire, ce qui permet de comprendre et de contrôler chaque étape — et c'est aussi ce qui rend le nombre de réglages et les interactions complexes.


---

<a id="ch-3"></a>

# 3. Architecture et diagrammes

> **Périmètre.** Audit statique de VectTauri au commit `301c129e` (version 2.0.0, `manifest.json:10`). Les diagrammes sont dérivés du code de ce commit ; les affirmations structurantes renvoient à `src/...:LIGNE`. Les diagrammes Merise, leur dictionnaire de données et leurs limites sont dans la section 10.

## 3.0 Comment lire cette section

- **C4 en flowchart.** La syntaxe C4 native (`C4Context`, `C4Container`, `C4Component`) est reconnue par Mermaid 11.12.2 et des sources natives sont conservées dans `diagrams/native-c4/`. Leur mise en page automatique superpose les libellés dès que le graphe est dense. Les diagrammes publiés utilisent donc la notation C4 en **flowchart** — mêmes frontières, mêmes technologies, mêmes relations — avec des sous-graphes pour les frontières et des pointillés pour les systèmes externes. C'est la convention explicitement prévue en cas de rendu C4 natif inexploitable.
- **Sens de lecture.** Les flèches vont de l'appelant vers l'appelé, ou de la source de données vers son consommateur. Une flèche pointillée porte une relation d'implémentation, de dépendance ou de participation d'acteur. Les bases sont des cylindres ; les systèmes externes sont gris et pointillés.
- **Séquences.** De haut en bas ; `par` / `and` signalent deux branches concurrentes ; les notes jaunes rappellent une règle ou une limite.
- **Cas d'utilisation.** Les boîtes jaunes à pictogramme sont des acteurs ; les stades bleus sont des cas d'utilisation ; `«include»` et `«extend»` sont des flèches pointillées. Pour rester lisibles, les cas sont répartis en trois vues thématiques ; aucun lien n'est dessiné quand il n'apporte pas d'information.
- **Assets.** Chaque diagramme existe en `.mmd` (source), `.svg` et `.png` (rendus) dans `audit-ia/diagrams/`. Les images ci-dessous sont les SVG ; le PNG homonyme est utile pour les outils qui n'affichent pas le SVG.
- **Validation.** Mermaid 11.12.2 (bundle local) + Chromium Playwright. Les 21 diagrammes publiés ont été parsés puis rendus, et les PNG ont été inspectés visuellement. Les 4 sources C4 natives ont été parsées. Détail en fin de section.

### Index des diagrammes

| # | Diagramme | Source `.mmd` | Rendu | Ce qu'il montre |
|---|---|---|---|---|
| 1 | C4 niveau 1 — contexte | [`c4-niveau1-contexte.mmd`](audit-ia/diagrams/c4-niveau1-contexte.mmd) | [SVG](audit-ia/diagrams/c4-niveau1-contexte.svg) · [PNG](audit-ia/diagrams/c4-niveau1-contexte.png) | VectTauri et ses acteurs / systèmes externes |
| 2 | C4 niveau 2 — conteneurs | [`c4-niveau2-conteneurs.mmd`](audit-ia/diagrams/c4-niveau2-conteneurs.mmd) | [SVG](audit-ia/diagrams/c4-niveau2-conteneurs.svg) · [PNG](audit-ia/diagrams/c4-niveau2-conteneurs.png) | Plan de déploiement logique dans la WebView |
| 3 | C4 niveau 2 — chaîne IA | [`c4-niveau2-chaine-ia.mmd`](audit-ia/diagrams/c4-niveau2-chaine-ia.mmd) | [SVG](audit-ia/diagrams/c4-niveau2-chaine-ia.svg) · [PNG](audit-ia/diagrams/c4-niveau2-chaine-ia.png) | Flux entre EventBase, LoreBase, mémoires dérivées, LLM et stockage |
| 4 | C4 niveau 3 A — extraction | [`c4-niveau3-composants-extraction.mmd`](audit-ia/diagrams/c4-niveau3-composants-extraction.mmd) | [SVG](audit-ia/diagrams/c4-niveau3-composants-extraction.svg) · [PNG](audit-ia/diagrams/c4-niveau3-composants-extraction.png) | Composants d'extraction et d'ingestion |
| 5 | C4 niveau 3 B — récupération / injection | [`c4-niveau3-composants-retrieval.mmd`](audit-ia/diagrams/c4-niveau3-composants-retrieval.mmd) | [SVG](audit-ia/diagrams/c4-niveau3-composants-retrieval.svg) · [PNG](audit-ia/diagrams/c4-niveau3-composants-retrieval.png) | Recherche, Agent Mode, StoryArc, injection |
| 6 | C4 niveau 3 C — LoreBase | [`c4-niveau3-composants-lorebase.mmd`](audit-ia/diagrams/c4-niveau3-composants-lorebase.mmd) | [SVG](audit-ia/diagrams/c4-niveau3-composants-lorebase.svg) · [PNG](audit-ia/diagrams/c4-niveau3-composants-lorebase.png) | Sélection, pick, clés/vecteurs, livraison World Info |
| 7 | C4 niveau 3 D — mémoires dérivées | [`c4-niveau3-composants-derives.mmd`](audit-ia/diagrams/c4-niveau3-composants-derives.mmd) | [SVG](audit-ia/diagrams/c4-niveau3-composants-derives.svg) · [PNG](audit-ia/diagrams/c4-niveau3-composants-derives.png) | Entity-Lore, Living Lore, Story State |
| 8 | Cas d'usage — mémoire conversationnelle | [`cas-utilisation-memoire-conversationnelle.mmd`](audit-ia/diagrams/cas-utilisation-memoire-conversationnelle.mmd) | [SVG](audit-ia/diagrams/cas-utilisation-memoire-conversationnelle.svg) · [PNG](audit-ia/diagrams/cas-utilisation-memoire-conversationnelle.png) | Vectoriser, discuter, rechercher, corriger |
| 9 | Cas d'usage — LoreBase et évaluation | [`cas-utilisation-lorebase-evaluation.mmd`](audit-ia/diagrams/cas-utilisation-lorebase-evaluation.mmd) | [SVG](audit-ia/diagrams/cas-utilisation-lorebase-evaluation.svg) · [PNG](audit-ia/diagrams/cas-utilisation-lorebase-evaluation.png) | Sélection, pick, lore vivant, Entity-Lore, bench |
| 10 | Cas d'usage — exploitation et intégrations | [`cas-utilisation-exploitation-integrations.mmd`](audit-ia/diagrams/cas-utilisation-exploitation-integrations.mmd) | [SVG](audit-ia/diagrams/cas-utilisation-exploitation-integrations.svg) · [PNG](audit-ia/diagrams/cas-utilisation-exploitation-integrations.png) | Configurer, diagnostiquer, API publique, Agent natif |
| 11 | Séquence — réponse, retrieval et injection | [`sequence-reponse-retrieval-injection.mmd`](audit-ia/diagrams/sequence-reponse-retrieval-injection.mmd) | [SVG](audit-ia/diagrams/sequence-reponse-retrieval-injection.svg) · [PNG](audit-ia/diagrams/sequence-reponse-retrieval-injection.png) | Ce qui se passe avant chaque réponse |
| 12 | Séquence — extraction EventBase | [`sequence-extraction-eventbase.mmd`](audit-ia/diagrams/sequence-extraction-eventbase.mmd) | [SVG](audit-ia/diagrams/sequence-extraction-eventbase.svg) · [PNG](audit-ia/diagrams/sequence-extraction-eventbase.png) | Vectorisation manuelle et auto-sync |
| 13 | Séquence — Agent Mode | [`sequence-agent-mode.mmd`](audit-ia/diagrams/sequence-agent-mode.mmd) | [SVG](audit-ia/diagrams/sequence-agent-mode.svg) · [PNG](audit-ia/diagrams/sequence-agent-mode.png) | Planner et requêtes ajoutées |
| 14 | Séquence — pick LoreBase | [`sequence-lorebase-pick.mmd`](audit-ia/diagrams/sequence-lorebase-pick.mmd) | [SVG](audit-ia/diagrams/sequence-lorebase-pick.svg) · [PNG](audit-ia/diagrams/sequence-lorebase-pick.png) | Jev, Haute précision, livraison World Info |
| 15 | Séquence — Living Lore | [`sequence-living-lore.mmd`](audit-ia/diagrams/sequence-living-lore.mmd) | [SVG](audit-ia/diagrams/sequence-living-lore.svg) · [PNG](audit-ia/diagrams/sequence-living-lore.png) | Versions et propositions du lore vivant |
| 16 | Séquence — démarrage | [`sequence-demarrage.mmd`](audit-ia/diagrams/sequence-demarrage.mmd) | [SVG](audit-ia/diagrams/sequence-demarrage.svg) · [PNG](audit-ia/diagrams/sequence-demarrage.png) | Initialisation et enregistrement des intégrations |
| 17 | Merise — MCD 1/2 | [`merise-mcd-memoire-et-recit.mmd`](audit-ia/diagrams/merise-mcd-memoire-et-recit.mmd) | [SVG](audit-ia/diagrams/merise-mcd-memoire-et-recit.svg) · [PNG](audit-ia/diagrams/merise-mcd-memoire-et-recit.png) | Mémoire, récit, profils ; voir section 10 |
| 18 | Merise — MCD 2/2 | [`merise-mcd-lorebase-et-lore-vivant.mmd`](audit-ia/diagrams/merise-mcd-lorebase-et-lore-vivant.mmd) | [SVG](audit-ia/diagrams/merise-mcd-lorebase-et-lore-vivant.svg) · [PNG](audit-ia/diagrams/merise-mcd-lorebase-et-lore-vivant.png) | LoreBase et lore vivant ; voir section 10 |
| 19 | Merise — MLD 1/2 | [`merise-mld-memoire.mmd`](audit-ia/diagrams/merise-mld-memoire.mmd) | [SVG](audit-ia/diagrams/merise-mld-memoire.svg) · [PNG](audit-ia/diagrams/merise-mld-memoire.png) | Tables mémoire et récit ; voir section 10 |
| 20 | Merise — MLD 2/2 | [`merise-mld-lorebase.mmd`](audit-ia/diagrams/merise-mld-lorebase.mmd) | [SVG](audit-ia/diagrams/merise-mld-lorebase.svg) · [PNG](audit-ia/diagrams/merise-mld-lorebase.png) | Tables LoreBase et lore vivant ; voir section 10 |
| 21 | Merise — vues dérivées | [`merise-vues-derivees.mmd`](audit-ia/diagrams/merise-vues-derivees.mmd) | [SVG](audit-ia/diagrams/merise-vues-derivees.svg) · [PNG](audit-ia/diagrams/merise-vues-derivees.png) | Concepts reconstruits, non persistés |

Sources C4 natives conservées, non publiées comme images : [`c4-niveau1-contexte.native.mmd`](audit-ia/diagrams/native-c4/c4-niveau1-contexte.native.mmd), [`c4-niveau2-conteneurs.native.mmd`](audit-ia/diagrams/native-c4/c4-niveau2-conteneurs.native.mmd), [`c4-niveau3-composants-eventbase-ia.native.mmd`](audit-ia/diagrams/native-c4/c4-niveau3-composants-eventbase-ia.native.mmd), [`c4-niveau3-composants-lorebase-derives.native.mmd`](audit-ia/diagrams/native-c4/c4-niveau3-composants-lorebase-derives.native.mmd). Elles sont valides pour Mermaid 11.12.2 mais leur rendu automatique est illisible sur ce volume de relations ; les flowcharts publiés portent la même information.

---

## 3.1 C4 niveau 1 — contexte

![C4 niveau 1 — VectTauri et son contexte](audit-ia/diagrams/c4-niveau1-contexte.svg)

*Source : [`c4-niveau1-contexte.mmd`](audit-ia/diagrams/c4-niveau1-contexte.mmd) — rendu : [PNG](audit-ia/diagrams/c4-niveau1-contexte.png).*

VectTauri est une extension JavaScript chargée par l'hôte : le manifeste désigne `index.js` et expose `vecttauri_rearrangeChat` comme intercepteur de génération (`manifest.json:6-7`). `index.js` importe `src/index.js` par effet de bord et réexporte `onUpdate` (`index.js:1-4`). L'extension est donc un seul système logiciel, exécuté dans la WebView de TauriTavern / SillyTavern, avec des dépendances externes pour les modèles, les vecteurs et le stockage.

| Élément C4 | Type | Rôle vérifié dans le code | Preuves |
|---|---|---|---|
| Joueur / utilisateur | Personne | Configure, discute, consulte, corrige et exporte. | Interfaces et routes décrites ci-dessous |
| VectTauri | Système | EventBase, Agent Mode, StoryArc, LoreBase, Living Lore, Entity-Lore, Story State, API publique, outils Agent. | `manifest.json:14` ; `src/index.js:619`, `src/index.js:721-1045` |
| TauriTavern / SillyTavern (hôte) | Système externe | Fournit la WebView, les événements, l'interception de génération, les prompts, le World Info, les settings, les chats et le proxy des modèles. | `src/index.js:578-616`, `src/index.js:980-1033`, `src/sillytavern/settings.js:3-4`, `src/sillytavern/chat.js:18-22` |
| Fournisseurs LLM | Système externe | Extraction, planning, liens, pick haute précision, rédaction Entity-Lore / Living Lore / Story State, complétion de la réponse par l'hôte. | `src/features/llm-provider/llm-provider-call.js:385`, `:699` |
| Fournisseurs d'embeddings | Système externe | Embeddings des documents et des requêtes ; selon le backend, côté hôte ou côté WebView. | `src/features/embedding/providers.js:34-64`, `src/features/vector-backend/vector-api.js:764`, `:814` |
| Qdrant | Système externe | Stocke les points d'événements, les clés LoreBase et les vecteurs LoreBase ; en TauriTavern, le contrat Similharity est servi par le transport intégré. | `src/features/vector-backend/qdrant.js:1-27`, `:298-309`, `src/features/vector-backend/builtin-qdrant.js:1-8` |
| SillyTavern Vector Storage (Vectra) | Système externe | Backend Standard par `/api/vector/*` ; Vectra ne restitue que `{hash, text, index}` si le plugin/transport n'est pas utilisé. | `src/features/vector-backend/standard.js:1-23`, `src/features/eventbase/eventbase-schema.js:404-413` |
| Stockage hôte et local | Système externe | `settings.json`, fichiers de chat, lorebooks, localStorage, KV d'extension TauriTavern. | `src/sillytavern/settings.js:3-4`, `src/sillytavern/chat.js:18-22`, `src/features/vector-backend/builtin-store.js:1-25` |
| Autres extensions | Système externe | Appellent l'API publique `VectFox` et écoutent les événements `vectfox_*`. | `src/features/public-api/public-api.js:1-12` |
| Agent natif TauriTavern | Système externe | Appelle `search_memory` et `where_were_we`, outils en lecture seule enregistrés auprès de l'hôte. | `src/features/agent-tools/agent-tools.js:1-15` |

Point d'architecture important : en TauriTavern, le namespace `/api/plugins/similharity/*` n'est pas forcément un plugin Node externe. Le transport intégré s'installe au chargement si `window.__TAURI_RUNNING__` est vrai (`src/features/vector-backend/backend-registry.js:20`) et intercepte ce namespace (`src/features/vector-backend/builtin-transport.js:30-37`) ; c'est lui qui exécute le contrat Similharity dans la WebView et qui sert les routes Qdrant, LoreBase et le stockage de métadonnées (`src/features/vector-backend/builtin-similharity.js:1-20`). C'est une nuance de frontière importante entre « VectTauri » et « Qdrant » : le code VectTauri contient son propre adaptateur de transport.

---

## 3.2 C4 niveau 2 — conteneurs

![C4 niveau 2 — plan de déploiement logique](audit-ia/diagrams/c4-niveau2-conteneurs.svg)

*Source : [`c4-niveau2-conteneurs.mmd`](audit-ia/diagrams/c4-niveau2-conteneurs.mmd) — rendu : [PNG](audit-ia/diagrams/c4-niveau2-conteneurs.png).*

### 3.2.1 Un seul artefact déployé, des conteneurs logiques

VectTauri n'est pas composé de services déployés séparément : le manifeste charge un seul fichier JavaScript (`manifest.json:7`) qui importe `src/index.js` par effet de bord et réexporte `onUpdate` (`index.js:1-4`). Les « conteneurs » de ce niveau sont des **groupes logiques de modules** à l'intérieur de la même extension, exécutés dans la même WebView. Ce choix de lecture est volontaire : il permet de comprendre les responsabilités sans laisser croire à une architecture microservices. Le démarrage est une séquence de `initSteps` exécutée par `src/index.js` (`src/index.js:721-1045`), qui monte les features et leurs interfaces.

| Conteneur logique | Responsabilité | Preuves principales |
|---|---|---|
| Interface VectTauri | Panneau de réglages, Database Browser, pages StoryArc et Agent Mode, sélection LoreBase, cartes World Info, tests et diagnostics. | `src/features/settings-panel/settings-panel.js:88-110` ; `src/features/database-browser/database-browser.js` ; `src/features/lorebase/lorebase-selection-screen.js:1-27` |
| Orchestrateur | Démarrage, événements de chat, intercepteur de génération, câblage entre features. | `src/index.js:570`, `:578-616`, `:721-1045` |
| Moteurs IA | EventBase, LoreBase, mémoires dérivées (Entity-Lore, Living Lore, Story State). | `src/features/eventbase/index.js:1-21`, `src/features/lorebase/index.js:1-47`, `src/features/entity-lore/index.js:1-15` |
| Socle vectoriel et modèles | API vectorielle, registre Standard/Qdrant, transport Similharity intégré, embeddings, `postChatCompletion`, files et disjoncteurs. | `src/features/vector-backend/vector-api.js:1-25`, `src/features/vector-backend/backend-registry.js:24-30`, `src/features/llm-provider/llm-provider-call.js:385` |
| Intégrations | API publique `VectFox`, outils de l'Agent natif, commandes slash, reçus de mémoire, Where were we. | `src/features/public-api/public-api.js:1-12`, `src/features/agent-tools/agent-tools.js:1-15`, `src/index.js:962`, `:1042` |
| Hébergement | La page SillyTavern chargée dans la WebView TauriTavern ; l'hôte fournit l'API JavaScript, les événements, les prompts et le stockage. | `src/index.js:980-1033`, `src/sillytavern/settings.js:3-4` |
| Stockage durable | `extension_settings.vecttauri` (settings), `chatMetadata`, lorebooks, KV d'extension TauriTavern, Qdrant, Vectra. | `src/features/vector-backend/builtin-store.js:1-25`, `src/features/lorebase/lorebase-books.js:32`, `src/shared/living-lore-core.js:35` |

Pour rester lisible, le diagramme ne trace que les relations principales de l'interface : celle-ci appelle aussi le socle (Database Browser, Diagnostics, tests de connexion) et les intégrations (page PublicAPI, Recall Lab). Les flux secondaires ne changent pas les frontières.

Le détail du stockage est donné dans la section 10 : les settings de collections, les sélections LoreBase et l'état narratif vivent dans `extension_settings.vecttauri` (`src/sillytavern/settings.js:3-4`) ; les événements et les vecteurs LoreBase vivent dans Qdrant ou Vectra ; le lore vivant vit dans `chatMetadata` (`src/sillytavern/chat.js:18-22`, `src/shared/living-lore.js:21`). En TauriTavern, les métadonnées de chunks du transport intégré peuvent vivre dans le KV d'extension (`__TAURITAVERN__.api.extension.store`) ou, à défaut, dans `extension_settings.vecttauri.builtinStores` (`src/features/vector-backend/builtin-store.js:1-25`, `:174-178`).

### 3.2.2 Lecture de la chaîne de traitement IA

![C4 niveau 2 — chaîne de traitement IA](audit-ia/diagrams/c4-niveau2-chaine-ia.svg)

*Source : [`c4-niveau2-chaine-ia.mmd`](audit-ia/diagrams/c4-niveau2-chaine-ia.mmd) — rendu : [PNG](audit-ia/diagrams/c4-niveau2-chaine-ia.png).*

Cette vue complète le plan de déploiement en montrant les flux entre les conteneurs. Elle se lit avec les séquences de la section 3.5 :

- **Extraction et écriture.** L'hôte déclenche l'auto-sync ou l'utilisateur lance Vectorize Content. EventBase découpe le chat en fenêtres, appelle le LLM et écrit les événements via le socle vectoriel (`src/features/eventbase/content-vectorizer.js:108`, `:969` ; `src/features/eventbase/eventbase-chat-sync.js:469` ; `src/features/eventbase/eventbase-workflow.js:320`).
- **Réponse.** L'intercepteur prépare la mémoire avant la réponse. Le pick LoreBase est lancé **en parallèle** de l'étape EventBase, puis les picks sont tenus pour le scan World Info suivant (`src/index.js:585-614` ; `src/features/lorebase/lorebase-reply.js:748-768`).
- **Mémoires dérivées.** Entity-Lore, Living Lore et Story State lisent les événements stockés et écrivent respectivement dans les lorebooks (via l'hôte), dans `chatMetadata` et dans les settings (`src/index.js:107-129` ; `src/features/entity-lore/entity-lore.js:202-216` ; `src/features/living-lore/living-lore.js:219-232` ; `src/features/vecttauri/story-state.js:18-25`).
- **Socle partagé.** EventBase, LoreBase et les mémoires dérivées convergent vers le socle vectoriel (embeddings et banques) et vers les adaptateurs LLM (`src/features/eventbase/eventbase-retrieval.js:867` ; `src/features/lorebase/lorebase-reply.js:445-492` ; `src/features/llm-provider/llm-provider-call.js:385`).

---

## 3.3 C4 niveau 3 — composants des parties IA

Le niveau 3 est volontairement réparti en quatre vues pour rester lisible. Chaque vue reprend des composants logiques ; un même module peut apparaître dans deux vues. Les sources C4 natives équivalentes sont dans `diagrams/native-c4/` et ne sont pas publiées comme images du fait de leur mise en page.

### 3.3.1 Vue A — orchestration, extraction et stockage

![C4 niveau 3 A — extraction EventBase](audit-ia/diagrams/c4-niveau3-composants-extraction.svg)

*Source : [`c4-niveau3-composants-extraction.mmd`](audit-ia/diagrams/c4-niveau3-composants-extraction.mmd) — rendu : [PNG](audit-ia/diagrams/c4-niveau3-composants-extraction.png).*

| Composant | Responsabilité | Preuves |
|---|---|---|
| Orchestrateur | Écoute les événements de chat, planifie l'auto-sync et câble les features. | `src/index.js:570`, `:980-999` |
| Auto-sync et fenêtres | Vérifie les conditions de l'auto-sync, construit les fenêtres et le commit boundary, tient le marqueur de départ, reprend les fenêtres en échec. | `src/index.js:570`, `src/features/eventbase/eventbase-chat-sync.js:320-468`, `:469-553` |
| Pipeline d'ingestion | Exécute `runEventBaseIngestion` : extraction par fenêtre, insertions, reprises, progression, liaison des nouveaux événements. | `src/features/eventbase/eventbase-workflow.js:320`, `:809`, `:1082`, `:1511` |
| Extracteur et schéma | Construit le prompt, appelle le LLM, parse le JSON, valide les événements, produit `event_id`, les champs de source et `timeline_sort_key` ; schéma 1.7. | `src/features/eventbase/eventbase-extractor.js:454`, `:602`, `:774-783`, `src/features/eventbase/eventbase-schema.js:60`, `:274`, `:385` |
| Store EventBase | Hash de point, insertion, enregistrement, pins, caches, progression et fenêtres. | `src/features/eventbase/eventbase-store.js:489-600`, `:1884` ; commentaire du pointeur `:45-75` |
| API vectorielle, backends et embeddings | `getQueryVector`, `insertVectorItems`, `queryCollection`, `searchCollectionsTogether`, backends Standard et Qdrant, transport Similharity intégré. | `src/features/vector-backend/vector-api.js:487`, `:764`, `:889` ; `src/features/vector-backend/backend-registry.js:367` ; `src/features/vector-backend/builtin-transport.js:30-37` |
| LLM provider | `postChatCompletion` : chemin manuel OpenRouter/vLLM ou profil de connexion SillyTavern ; files, disjoncteurs et rapports. | `src/features/llm-provider/llm-provider-call.js:81-133`, `:385`, `:699` |
| Settings et records | `extension_settings.vecttauri` : collections, registre, pins, fusions d'entités, progression. | `src/features/collections/collection-metadata.js:25-42`, `:147-162` ; `src/features/collections/collection-loader.js:100-106` |

Le point de code qui garantit la durabilité de l'extraction est l'ordre de `_finalizeBatch` : l'insertion est tentée **avant** de marquer les fenêtres extraites et d'avancer le pointeur (`src/features/eventbase/eventbase-workflow.js:1082-1101`). Une fenêtre en échec reste sur `unfinishedWindows` et sera renvoyée (`src/features/eventbase/eventbase-workflow.js` et le commentaire du pointeur dans `src/features/eventbase/eventbase-store.js:45-75`).

### 3.3.2 Vue B — récupération, Agent Mode, StoryArc et injection

![C4 niveau 3 B — récupération et injection](audit-ia/diagrams/c4-niveau3-composants-retrieval.svg)

*Source : [`c4-niveau3-composants-retrieval.mmd`](audit-ia/diagrams/c4-niveau3-composants-retrieval.mmd) — rendu : [PNG](audit-ia/diagrams/c4-niveau3-composants-retrieval.png).*

| Composant | Responsabilité | Preuves |
|---|---|---|
| Intercepteur et étape de réponse | `vecttauri_rearrangeChat` appelle l'étape de réponse ; celle-ci vide les blocs puis lance l'étape EventBase et le pick LoreBase en parallèle, au niveau de l'orchestrateur. | `src/index.js:578-616`, `src/features/eventbase/eventbase-reply.js:187-315` |
| Récupération et aiguillage | `runEventBaseRetrieval` choisit StoryArc s'il est actif, sinon Agent Mode, sinon la recherche simple. | `src/features/eventbase/eventbase-workflow.js:1641`, `src/features/eventbase/agentic-retrieval.js:97-112` |
| Recherche hybride et rerank | Deux textes de requête (`keywordQuery`, `searchText`), embeddings, requêtes hybrides, déduplication, rerank JavaScript ou natif Qdrant. | `src/features/eventbase/eventbase-retrieval.js:867`, `:954-976` ; `src/features/eventbase/eventbase-search.js:97` |
| Agent Mode | Le planner tourne en parallèle du pré-search ; ses requêtes sont validées, dédupliquées et exécutées ; les sièges ajoutés ne remplacent pas ceux du pré-search. | `src/features/eventbase/agentic-retrieval.js:97-112`, `:219-279`, `:306-526` |
| StoryArc | Routeur, recettes narratives, lecture des liens `story_links` ; prioritaire sur Agent Mode. | `src/features/eventbase/story-arc-core.js:165` ; `src/features/eventbase/agentic-retrieval.js:101-102`, `:124-186` ; `src/features/eventbase/story-arc-links.js:280-291` |
| Formatage, budget et injection | Formate les souvenirs, applique le budget, place les blocs dans `extension_prompts` ; Core Facts, Story State et citations exactes passent par les mêmes slots. | `src/features/eventbase/eventbase-workflow.js:1888-1922` ; `src/features/eventbase/eventbase-reply.js:118-167` |
| Summarizer et ghosting | Le Summarizer pose un bloc de n- derniers événements ; le ghosting retire du prompt les messages qu'EventBase a **déjà lus**. L'arête vers l'hôte résume ces deux effets distincts. | `src/features/eventbase/eventbase-reply.js:256-287` ; `src/features/eventbase/summarizer-injection.js:1-17` |
| Socle vectoriel et embeddings | `getQueryVector`, `queryCollection`, `searchEventCollection`, backends. | `src/features/vector-backend/vector-api.js:764`, `:889` |
| LLM provider | Planner, routeur StoryArc, coupe de bloc et pick de fils. | `src/features/eventbase/agentic-retrieval.js:366`, `:563-735` ; `src/features/llm-provider/llm-provider-call.js:385` |

### 3.3.3 Vue C — LoreBase

![C4 niveau 3 C — LoreBase](audit-ia/diagrams/c4-niveau3-composants-lorebase.svg)

*Source : [`c4-niveau3-composants-lorebase.mmd`](audit-ia/diagrams/c4-niveau3-composants-lorebase.mmd) — rendu : [PNG](audit-ia/diagrams/c4-niveau3-composants-lorebase.png).*

| Composant | Responsabilité | Preuves |
|---|---|---|
| Préparation et tenue du pick | `prepareLoreBesideRetrieval` démarre le pick, attend EventBase et le pick, puis tient les picks pour le scan World Info suivant. | `src/features/lorebase/lorebase-reply.js:748-768` |
| Livres, sélections, disponibilité | Livres prenants, sélection en usage, entrées décidées, clés et vecteurs du modèle courant. | `src/features/lorebase/lorebase-reply.js:208-253`, `:508-526` ; `src/features/lorebase/lorebase-readiness.js:18-20` |
| Pick et décision | Trois choix : Fast and Cheap [Jev], Accurate and Fast [Jev], High Accuracy avec le modèle LoreBase ; second regard possible ; pins et carry over. | `src/features/lorebase/lorebase-reply.js:445-492` ; `src/features/lorebase/lorebase-reply-core.js:28-57` ; `src/features/lorebase/lorebase-jev-core.js:20-22`, `:212-233` |
| Clés, vecteurs et écriture | Lecture, écriture et suppression des clés LoreBase et des vecteurs, import/export, disponibilité. | `src/features/lorebase/lorebase-keys.js:2-8`, `:102`, `:242` ; `src/features/lorebase/lorebase-vectors.js:1-16`, `:289-307` ; `src/features/lorebase/lorebase-storage.js:1-30` |
| Livraison World Info | Au `WORLDINFO_ENTRIES_LOADED`, vide les clés des entrées décidées et ajoute les picks sans clés ; scan, budget World Info, rapport, testeur. | `src/features/lorebase/lorebase-delivery.js:104`, `:202`, `:265`, `:301-306` ; `src/features/lorebase/lorebase-delivery-core.js:1-21` |
| Sélections et verrous | Records `lorebase_books` par livre, sélections, verrous chat/personnage, entrées vues. | `src/features/lorebase/lorebase-books.js:32-59`, `:168-190` ; `src/features/lorebase/lorebase-selections-core.js:32-38` |
| Socle vectoriel, transport Similharity et embeddings | Recherche du pool, vecteurs, routes de clés `/lorebase/keys/*`. | `src/features/lorebase/lorebase-vectors.js:289-307` ; `src/features/lorebase/lorebase-routes.js:14-40` ; `src/features/lorebase/lorebase-jev.js:66-107` |
| LLM provider | Modèle LoreBase (Haute précision, clés) et Jev (via la route Similharity, pas `postChatCompletion`). | `src/features/lorebase/lorebase-connection.js:65-77` ; `src/features/llm-provider/llm-provider-call.js:385` ; `src/features/lorebase/lorebase-jev.js:66-107` |

Deux détails d'implémentation éclairent le modèle de données : les clés et le modèle d'embedding sont stockés avec le texte de chaque passage, de sorte qu'une entrée n'est prête que si ses clés et tous ses vecteurs du modèle courant existent (`src/features/lorebase/lorebase-readiness.js:1-20`). Les sélections sont conservées par livre dans `extension_settings.vecttauri.lorebase_books` (`src/features/lorebase/lorebase-books.js:32-59`).

### 3.3.4 Vue D — mémoires dérivées

![C4 niveau 3 D — mémoires dérivées](audit-ia/diagrams/c4-niveau3-composants-derives.svg)

*Source : [`c4-niveau3-composants-derives.mmd`](audit-ia/diagrams/c4-niveau3-composants-derives.mmd) — rendu : [PNG](audit-ia/diagrams/c4-niveau3-composants-derives.png).*

| Composant | Responsabilité | Preuves |
|---|---|---|
| Écouteurs de fin de run | Reçoivent la fin d'un run, les événements supprimés ou corrigés ; relaient vers l'API publique, Entity-Lore, Living Lore et les suggestions de fusion. Story State n'est pas appelé par ces écouteurs. | `src/index.js:107-129` ; `src/features/eventbase/eventbase-announcements.js` |
| Entity-Lore | Après un run, écrit ou met à jour les entrées des personnages dans un livre du chat ; crée le livre et les entrées via SillyTavern ; tient le record `entityLore` de la collection. | `src/index.js:112`, `src/features/entity-lore/entity-lore.js:202-216`, `:331-333`, `:575`, `:1197`, `:1234` |
| Living Lore | Lit les événements stockés, édite les entrées touchées et conserve versions et propositions dans `chatMetadata` ; le lorebook n'est jamais écrit. | `src/features/living-lore/living-lore.js:219-232`, `:378-531` ; `src/shared/living-lore.js:30-56` |
| Story State | Tient une note d'état par chat, mise à jour de façon incrémentale après les fenêtres extraites, avec version précédente et ancres ; `onExtractionRun` est appelé directement par `endRun` d'un auto-sync, et `onFullIngestionRun` par une ingestion complète. | `src/features/vecttauri/story-state.js:18-25`, `:204-249`, `:998-1012` ; injection dans `src/features/eventbase/eventbase-reply.js:134-137` |
| Settings, records et chat metadata | Persistance des records ; `story_state_by_chat`, `lorebase_books`, `entityLore`, `chatMetadata.vecttauri_living_lore`. | `src/features/vecttauri/story-state.js:18-25` ; `src/features/lorebase/lorebase-books.js:32` ; `src/features/entity-lore/entity-lore.js:331-333` ; `src/shared/living-lore-core.js:35` |
| LLM provider | Vérification des noms, rédaction des entrées et des mises à jour, note d'état. | `src/features/entity-lore/entity-lore-core.js` (appels via `askTextOnLoreBase`), `src/features/living-lore/living-lore.js:378-474`, `src/features/vecttauri/story-state.js:998-1012` |

Les mémoires dérivées sont, par construction, **non canoniques** : elles dépendent d'un run, d'un modèle et d'un état de chat. Leur stockage est décrit en section 10 ; ce sont des sorties persistées mais pas des sources de vérité des événements.

---

## 3.4 Cas d'utilisation

Les acteurs sont le Joueur, TauriTavern (hôte), l'Agent natif TauriTavern, les fournisseurs LLM, Qdrant et les autres extensions. Les acteurs secondaires ne sont reliés qu'aux cas où leur participation est structurante ; un acteur non relié peut tout de même participer à un cas par un mécanisme interne (par exemple Qdrant pour un vecteur de clé). Le tableau ci-dessous résume leur rôle.

| Acteur | Nature | Rôle | Preuves |
|---|---|---|---|
| Joueur / utilisateur | Humain | Configure, vectorise, discute, consulte, corrige, évalue, exporte, sélectionne et valide. | Voir les trois diagrammes et la section 10 |
| TauriTavern | Hôte | Émet les événements de chat, appelle l'intercepteur, fournit le World Info, les prompts, les settings et les chats. | `src/index.js:578-616`, `:980-1033` |
| Agent natif TauriTavern | Hôte | Appelle `search_memory` et `where_were_we`. | `src/features/agent-tools/agent-tools.js:1-15`, `:516-548` |
| Fournisseurs LLM | Service | Extraient, planifient, routent, choisissent, rédigent, mettent à jour. | `src/features/llm-provider/llm-provider-call.js:385`, `:699` |
| Qdrant | Base vectorielle | Stocke et recherche événements, clés et vecteurs LoreBase. | `src/features/vector-backend/qdrant.js:1-27` |
| Autres extensions | Systèmes externes | Lisent et écrivent via l'API publique, écoutent `vectfox_*`. | `src/features/public-api/public-api.js:1-12` |

### 3.4.1 Mémoire conversationnelle

![Cas d'usage — mémoire événementielle](audit-ia/diagrams/cas-utilisation-memoire-conversationnelle.svg)

*Source : [`cas-utilisation-memoire-conversationnelle.mmd`](audit-ia/diagrams/cas-utilisation-memoire-conversationnelle.mmd) — rendu : [PNG](audit-ia/diagrams/cas-utilisation-memoire-conversationnelle.png).*

Cette vue couvre le cycle quotidien : vectoriser, synchroniser, discuter, rechercher un souvenir, corriger ou épingler, consulter. Le cas « Discuter avec mémoire » inclut « Récupérer et injecter la mémoire » ; l'exécution de l'intercepteur et l'injection sont décrites dans la séquence 3.5.1. « Vectoriser » et « Synchroniser automatiquement » incluent l'extraction et le stockage : la vectorisation manuelle passe par `content-vectorizer.js:108` et `:969`, l'auto-sync par les événements de chat (`src/index.js:992-999`) et `runAutoSync` (`src/features/eventbase/eventbase-chat-sync.js:469`). La correction d'événements dispose des routes d'édition et de suppression d'EventBase (`src/features/eventbase/eventbase-event-edits.js:1-29`), et la consultation s'appuie sur le Database Browser, l'inspecteur de récupération et « Where were we » (`src/features/recap/index.js:1-4`, `src/features/vecttauri/retrieval-inspector.js:1-15`).

### 3.4.2 LoreBase, lore vivant et évaluation

![Cas d'usage — LoreBase, lore vivant et évaluation](audit-ia/diagrams/cas-utilisation-lorebase-evaluation.svg)

*Source : [`cas-utilisation-lorebase-evaluation.mmd`](audit-ia/diagrams/cas-utilisation-lorebase-evaluation.mmd) — rendu : [PNG](audit-ia/diagrams/cas-utilisation-lorebase-evaluation.png).*

Cette vue couvre les cas où le lorebook est la cible : sélectionner des entrées, générer clés et vecteurs, obtenir le lore adapté à la réponse (avec le pick Jev/Luna), relire les mises à jour du lore vivant, générer ou mettre à jour les entrées Entity-Lore, évaluer la qualité du lore. Le cas « Obtenir le lore adapté » inclut le pick (`src/features/lorebase/lorebase-reply.js:445-492`, `:628-668`), et la livraison passe par le World Info (`src/features/lorebase/lorebase-delivery.js:202-308`). Le cas « Évaluer la qualité du lore » est couvert par le testeur LoreBase et le bench (`src/features/lorebase/lorebase-tester.js:1-10`, `src/features/lorebase/lorebase-bench-runner.js:1-30`).

### 3.4.3 Exploitation et intégrations

![Cas d'usage — exploitation et intégrations](audit-ia/diagrams/cas-utilisation-exploitation-integrations.svg)

*Source : [`cas-utilisation-exploitation-integrations.mmd`](audit-ia/diagrams/cas-utilisation-exploitation-integrations.mmd) — rendu : [PNG](audit-ia/diagrams/cas-utilisation-exploitation-integrations.png).*

Cette vue rassemble la configuration, la gestion des collections, le diagnostic, l'export/import, l'évaluation de la mémoire, l'API publique et les outils de l'Agent natif. Les routes d'évaluation de la mémoire sont le Recall Lab (`src/features/recall-lab/index.js:1-5`) et le Query Tester / les diagnostics (`src/features/diagnostics/index.js:1-4`). L'export/import d'une collection est couvert par `collection-export.js` (`src/features/collections/collection-export.js:562-608`) et le PNG (`src/features/collections/png-export.js:1-34`). L'API publique et les outils Agent sont décrits dans `public-api.js:1-12` et `agent-tools.js:1-15`.

---

## 3.5 Diagrammes de séquence

Les séquences sont des reconstructions du chemin nominal, avec les branches importantes. Les branches d'erreur exhaustives (multi-comptes, collections archivées seules, modes expérimentaux, tests) ne sont pas toutes dessinées ; les citations permettent de remonter au code.

### 3.5.1 Réponse : préparation avant génération

![Séquence — réponse, récupération et injection](audit-ia/diagrams/sequence-reponse-retrieval-injection.svg)

*Source : [`sequence-reponse-retrieval-injection.mmd`](audit-ia/diagrams/sequence-reponse-retrieval-injection.mmd) — rendu : [PNG](audit-ia/diagrams/sequence-reponse-retrieval-injection.png).*

Points d'ordre vérifiés :

1. L'hôte appelle `vecttauri_rearrangeChat` (déclaré par `manifest.json:6`, exposé par `src/index.js:616`). L'intercepteur appelle `prepareReplyMemory`, qui prépare le contexte, applique éventuellement un profil de mémoire et calcule le budget de scène (`src/index.js:578-604`).
2. `prepareReplyMemory` appelle `prepareLoreBesideRetrieval` en lui passant l'étape EventBase comme travail à exécuter (`src/index.js:605-608`). À l'intérieur, `prepareLoreForReply` est lancé avant le `await` sur la récupération, puis les deux sont attendus (`src/features/lorebase/lorebase-reply.js:748-768`). Le pick n'est donc pas postérieur à la recherche : il est **concurrent**.
3. L'étape EventBase vide d'abord tous ses blocs de prompt, y compris quand la génération ne doit rien injecter (`src/features/eventbase/eventbase-reply.js:118-124`, `:187-193`). Elle applique ensuite les gardes (prompt silencieux, interrupteur maître, chat, longueur minimale, recherche activée) (`src/features/eventbase/eventbase-reply.js:189-217`).
4. Avant la recherche, les événements des messages supprimés en fin de chat sont purgés ; si le ghosting est actif, un auto-sync est lancé en parallèle (`src/features/eventbase/eventbase-reply.js:226-230`).
5. La récupération (`runEventBaseRetrieval`) résout les collections en usage et archive, puis `retrieveEventsForTurn` choisit StoryArc, Agent Mode ou la recherche simple (`src/features/eventbase/eventbase-workflow.js:1641-1725` ; `src/features/eventbase/agentic-retrieval.js:97-112`). La recherche embedde les textes de requête une fois, interroge les collections et renvoie des candidats ; le formatage et l'injection se font dans `eventbase-workflow.js:1888-1922`.
6. Le formatage du bloc, le budget partagé et le placement dans `extension_prompts` précèdent l'attente des lectures complémentaires. Le Summarizer, les Core Facts, Story State et la lecture des messages pour le ghosting tournent en parallèle (`src/features/eventbase/eventbase-reply.js:256-287`), puis le ghosting est appliqué (`:287`).
7. Une fois la récupération et le pick terminés, `prepareLoreBesideRetrieval` tient les picks pour le scan suivant (`src/features/lorebase/lorebase-reply.js:748-768`). L'hôte déclenche ensuite `WORLDINFO_ENTRIES_LOADED` ; Living Lore substitue les textes (listener ajouté par `living-lore-scan.js:41-42`), puis LoreBase arme le scan et vide les clés des entrées décidées (`src/features/lorebase/lorebase-delivery.js:72-74`, `:202-238`). L'ordre des listeners fait passer Living Lore avant l'armement LoreBase (`src/features/living-lore/living-lore-scan.js:37-42` ; `src/index.js:949-953`).
8. La génération du prompt et la réponse finale appartiennent à l'hôte ; VectTauri n'appelle pas le modèle de la réponse à la place de SillyTavern. Il fournit les blocs et les picks.

### 3.5.2 Extraction EventBase

![Séquence — extraction EventBase](audit-ia/diagrams/sequence-extraction-eventbase.svg)

*Source : [`sequence-extraction-eventbase.mmd`](audit-ia/diagrams/sequence-extraction-eventbase.mmd) — rendu : [PNG](audit-ia/diagrams/sequence-extraction-eventbase.png).*

- **Deux déclencheurs.** La vectorisation manuelle (`Vectorize Content`, `Sync chat` ou commandes) passe par le module de vectorisation (`src/features/eventbase/content-vectorizer.js:108`, `:682`, `:969`). L'auto-sync est déclenché par les événements de chat, débouncés (`src/index.js:570`, `:992-999`), puis vérifie l'interrupteur maître, le chat, la collection en usage, l'auto-sync de la collection et la disponibilité du backend (`src/features/eventbase/eventbase-chat-sync.js:320-468`).
- **Fenêtres.** L'ingestion lit le pointeur de la collection (`extractedWindows`, `vectorizationTip`, `unfinishedWindows`, etc.) et les fenêtres évitées (`src/features/eventbase/eventbase-store.js:45-75`), puis calcule les fenêtres et le commit boundary (`src/features/eventbase/eventbase-workflow.js:320-600`).
- **Extraction.** Pour chaque lot, `extractEvents` appelle l'extracteur (`src/features/eventbase/eventbase-extractor.js:454`, `:602`). Le LLM produit des événements ; le parseur et `validateEvent` appliquent le vocabulaire `EVENT_TYPES`, les bornes d'importance, le schéma 1.7 (`src/features/eventbase/eventbase-schema.js:27-46`, `:60`, `:274-373`). L'extracteur ajoute `event_id` et les champs de provenance (`src/features/eventbase/eventbase-extractor.js:774-783`).
- **Durabilité.** L'insertion passe par `insertEvents` (`src/features/eventbase/eventbase-store.js:489-600`) ; le marquage des fenêtres et le pointeur n'ont lieu qu'après la réussite de l'insertion (`src/features/eventbase/eventbase-workflow.js:1082-1101`). Les fenêtres en échec restent sur `unfinishedWindows`.
- **Suites.** En fin de run, les écouteurs sont notifiés (`src/index.js:107-129`) : API publique, Entity-Lore, Living Lore, suggestions de fusion. Story State est lancé par `onExtractionRun` si l'auto-sync est actif (`src/features/eventbase/eventbase-workflow.js:674-678`). Les liens StoryArc des nouveaux événements sont lancés en arrière-plan si le mode StoryArc est actif (`src/features/eventbase/eventbase-workflow.js:1507-1518`).

### 3.5.3 Agent Mode

![Séquence — Agent Mode](audit-ia/diagrams/sequence-agent-mode.svg)

*Source : [`sequence-agent-mode.mmd`](audit-ia/diagrams/sequence-agent-mode.mmd) — rendu : [PNG](audit-ia/diagrams/sequence-agent-mode.png).*

- **Sélection du mode.** `retrieveEventsForTurn` donne la priorité à StoryArc, puis à Agent Mode si `agentic_retrieval_enabled` est vrai et que le backend est Qdrant ; sinon, recherche simple (`src/features/eventbase/agentic-retrieval.js:97-112`). Un backend non-Qdrant déclenche un avertissement de configuration et un repli.
- **Parallélisme.** `_retrieveWithPlanner` exécute en parallèle le pré-search (`retrieveEvents`) et `_searchPlannedQueries` (`src/features/eventbase/agentic-retrieval.js:219-223`). Le planner reçoit le chat récent et les paramètres de connexion, avec les limites de temps et de requêtes (`:306-438`). Un échec du planner ou une liste de requêtes vide n'annule pas le pré-search : le tour utilise le pré-search et signale une recherche en échec (`:225-233`, `:279-296`).
- **Requêtes ajoutées.** Chaque requête validée est embeddée puis recherchée dans les collections vivantes (`:456-526`). Les hits sont ajoutés aux sièges du pré-search par `seatPlannerHits`, sous conditions d'importance, de déduplication, de visibilité dans le contexte et de Core Facts (`:236-250`) ; les sièges du pré-search sont conservés.
- **Traçabilité.** Le debug du tour porte `agenticMode`, les requêtes, la rationale et les temps des appels (`:257-268`). Ces informations sont visibles par l'inspecteur de récupération ; elles ne sont pas persistées.

### 3.5.4 Pick LoreBase

![Séquence — pick LoreBase](audit-ia/diagrams/sequence-lorebase-pick.svg)

*Source : [`sequence-lorebase-pick.mmd`](audit-ia/diagrams/sequence-lorebase-pick.mmd) — rendu : [PNG](audit-ia/diagrams/sequence-lorebase-pick.png).*

- **Livres prenants.** Le pick ne lit que les livres du chat et la sélection en usage (verrouillée au chat, sinon au personnage) ; une entrée ne participe que si elle est sélectionnée et **prête** : clés stockées et vecteurs du modèle courant présents (`src/features/lorebase/lorebase-reply.js:208-253` ; `src/features/lorebase/lorebase-readiness.js:1-20`). Une entrée non prête produit un message et n'est pas envoyée.
- **Trois stratégies.** Fast and Cheap [Jev] et Accurate and Fast [Jev] reposent sur Jev, respectivement sur l'entrée entière et sur ses parties ; High Accuracy utilise le modèle LoreBase et peut faire un second regard (`src/features/lorebase/lorebase-reply-core.js:28-57` ; `src/features/lorebase/lorebase-reply.js:445-492`). Jev est appelé via la route Similharity `/api/plugins/similharity/lorebase/decisions`, pas via `postChatCompletion` (`src/features/lorebase/lorebase-jev.js:66-107` ; `src/features/lorebase/lorebase-routes.js:14-40`).
- **Pool de recherche.** Au-delà de 100 entrées, les deux textes de scène (dernier message et message précédent, coupés au plus récent) sont embeddés et recherchés en une requête par texte, sur l'ensemble des livres prenants ; le pool garde les 100 meilleures entrées (`src/features/lorebase/lorebase-jev-core.js:20-22`, `:189-233` ; `src/features/lorebase/lorebase-vectors.js:280-307`).
- **Budget et sortie.** Le budget Lore est consommé par le pick ; les pins du chat partent avant, puis le carry over des réponses précédentes ; l'envoi est enregistré dans `chatMetadata` (`src/features/lorebase/lorebase-reply.js:389-443`). Un pick réutilisable peut être repris sur swipe ou régénération (`:389-443`).
- **Livraison.** Après la tenue des picks, le scan World Info vide les clés des entrées décidées, ajoute les picks comme entrées sans clés et laisse SillyTavern scanner ; le budget World Info paie ses propres entrées d'abord, puis les picks, le plus nécessaire d'abord (`src/features/lorebase/lorebase-delivery.js:104-111`, `:202-320` ; `src/features/lorebase/lorebase-delivery-core.js:1-21`). Aucun lorebook n'est modifié par ce mécanisme ; les picks sont livrés dans le prompt (`lorebase-delivery-core.js:21`, `LOREBOOK_TAG = 'VectLorebook'`).

### 3.5.5 Living Lore

![Séquence — Living Lore](audit-ia/diagrams/sequence-living-lore.svg)

*Source : [`sequence-living-lore.mmd`](audit-ia/diagrams/sequence-living-lore.mmd) — rendu : [PNG](audit-ia/diagrams/sequence-living-lore.png).*

- **Déclencheurs.** Un run EventBase qui ajoute des événements notifie les écouteurs (`src/index.js:107-129`) ; Living Lore vérifie les entrées que les nouveaux événements nomment (`src/features/living-lore/living-lore.js:219-232`). La suppression ou la correction d'événements déclenche `checkLivingEvidenceSoon` (`src/index.js:118-125` ; `src/features/living-lore/living-lore.js:205-217`). « Check now » lance un run complet après confirmation, sur toutes les entrées dues (`src/features/living-lore/living-lore.js:234-252`).
- **Lecture des sources.** Living Lore lit les événements stockés (`readChatStoryEvents`), les livres du chat (sauf le livre propre d'Entity-Lore) et le record du chat (`chatMetadata.vecttauri_living_lore`) (`src/features/living-lore/living-lore.js:159-191` ; `src/shared/living-lore.js:21` ; `src/shared/living-lore-core.js:35`).
- **Édition.** Jev, s'il est configuré, dit d'abord si les événements appellent une édition ; le modèle LoreBase propose ensuite des éditions `find` / `replace` ; Jev peut vérifier les changements ; le maximum de longueur et les textes autorisés sont contrôlés (`src/features/living-lore/living-lore.js:378-474` ; `src/features/living-lore/living-lore-prompts.js:1-79`). Au plus cinq entrées par run automatique, trois appels à la fois (`src/features/living-lore/living-lore.js:29-31`, `:287-322` ; `:254-286`).
- **Stockage et livraison.** Les versions ont un texte, une ancre (`anchor`), une position de lecture, des changements et des preuves ; elles sont conservées dans le record du chat, pas dans le lorebook (`src/shared/living-lore-core.js:20-35`, `:49-75` ; `src/features/living-lore/living-lore.js:476-482`). La sixième version au-delà est abandonnée (`src/features/living-lore/living-lore-core.js:25`, `:379`). Le scan World Info remplace le contenu de l'entrée par la version courante si son ancre et ses preuves sont valides (`src/shared/living-lore.js:30-56` ; `src/features/living-lore/living-lore-scan.js:21-42`).
- **Décisions utilisateur.** Accepter, rejeter, annuler ou verrouiller modifie le record du chat (`src/features/living-lore/living-lore.js:544-552`). Avec « Ask before each update », la version reste une proposition (`:451`) ; les versions dont une preuve a été supprimée ou corrigée ne sont plus envoyées (`:193-203`).

### 3.5.6 Démarrage

![Séquence — démarrage](audit-ia/diagrams/sequence-demarrage.svg)

*Source : [`sequence-demarrage.mmd`](audit-ia/diagrams/sequence-demarrage.mmd) — rendu : [PNG](audit-ia/diagrams/sequence-demarrage.png).*

- L'hôte charge le manifeste et le fichier `index.js` (`manifest.json:6-7`), qui importe `src/index.js` par effet de bord et réexporte `onUpdate` (`index.js:1-4`). `publishPublicApi()` est appelé avant l'initialisation (`src/index.js:619`), et l'intercepteur est posé sur `window` (`src/index.js:616`). Le hook de mise à jour recharge la page (`manifest.json:16-18` ; `src/index.js:1072-1075`).
- L'initialisation est une suite ordonnée de `initSteps` exécutée dans jQuery (`src/index.js:624`, `:721-1060`). Les migrations et la fusion des réglages par défaut précèdent le montage (`:891-892`) ; cette fusion est la seule étape fatale (`:1046-1055`). Les autres étapes sont best-effort et journalisées.
- Le panneau et le menu wand sont montés, puis LoreBase, Living Lore, le reçu de mémoire et les commandes slash sont initialisés (`src/index.js:923-962`). Le démarrage réseau (découverte des collections, suppression des collections retirées, index EventBase, version du transport) est lancé sans attente (`src/index.js:967-978` ; `src/app/network-startup.js:110-163`).
- Les écouteurs d'événements de chat sont enregistrés (`src/index.js:980-1033`) ; l'API publique passe prête et émet `vectfox_ready` (`src/index.js:1035-1037` ; `src/features/public-api/public-api.js:307-317`). Les outils Agent natifs sont enregistrés sans attente (`src/index.js:1042-1044` ; `src/features/agent-tools/agent-tools.js:516-548`).

---

## 3.6 Invariants transverses

| Invariant | Ce que fait le code | Preuves |
|---|---|---|
| Pas de fenêtre marquée avant stockage | L'insertion des événements précède `markWindowExtracted` et l'avance du pointeur. | `src/features/eventbase/eventbase-workflow.js:1082-1101` |
| Une réponse sans mémoire ne réinjecte pas l'ancienne | Les blocs EventBase, Core Facts, Story State, Summarizer et Exact Quotes sont vidés au début de chaque étape. | `src/features/eventbase/eventbase-reply.js:118-124`, `:189` |
| Le pick LoreBase n'est pas séquentiel à la recherche | `prepareLoreForReply` est lancé avant la récupération puis attendu avec elle. | `src/features/lorebase/lorebase-reply.js:748-768` ; `src/index.js:605-608` |
| Les picks ne sont livrés qu'au scan suivant | `holdLoreForNextScan` est appelé après EventBase et le pick ; le scan World Info les prend ensuite. | `src/features/lorebase/lorebase-reply.js:748-768` ; `src/features/lorebase/lorebase-delivery.js:104-111`, `:202-238` |
| Living Lore n'écrit jamais les lorebooks | Les versions vivent dans `chatMetadata` ; le scan substitue le texte. | `src/features/living-lore/living-lore.js:1-8` ; `src/shared/living-lore.js:1-13` ; `src/features/living-lore/living-lore-scan.js:1-5` |
| Une entrée LoreBase n'est prête qu'avec clés et vecteurs du modèle courant | `isEntryReady` combine `hasStoredKeys` et `hasStoredCurrentVectors`. | `src/features/lorebase/lorebase-readiness.js:18-20` |
| Les événements ne sont lus que depuis la collection en usage | Les lecteurs de la réponse et de l'auto-sync passent par `collectionInUse` / `resolveEventBaseRunTarget`. | `src/features/eventbase/eventbase-chat-collections.js:131-160` ; `src/features/eventbase/eventbase-workflow.js:350-370` |
| Les mentions narratives ne sont pas des entités stockées | `Personnage`, `Lieu`, `Objet`, `Concept` sont dérivés des listes du payload ; `FilNarratif` est dérivé de `story_links.thread`. | `src/features/eventbase/eventbase-schema.js:341-367` ; `src/features/eventbase/story-arc-links-core.js:440-465` ; section 10 |

---

## 3.7 Validation et limites

### 3.7.1 Validation effectuée

- **Outillage.** Mermaid **11.12.2** exécuté localement avec Chromium (Playwright) ; pour chaque diagramme, `mermaid.parse()` puis `mermaid.render()` ; les SVG et PNG sont générés depuis le même source `.mmd`.
- **Résultat.** Les **21 diagrammes publiés** sont parsés et rendus sans erreur. Les 4 sources C4 natives ont aussi été parsées. La méthode, le résultat et les conventions de reproduction sont consignés dans [`audit-ia/diagrams/README.md`](audit-ia/diagrams/README.md).
- **Contrôle visuel.** Les PNG ont été ouverts et inspectés après le rendu. Les premiers C4 natifs et le cas d'usage global initial, illisibles par chevauchement, ont été retirés des assets publiés ; les versions flowchart et les trois vues thématiques les remplacent. Les séquences, MCD, MLD et la vue des concepts dérivés ont été inspectés : pas de boîte superposée ni de libellé tronqué constaté sur les rendus finaux. La limite reste la taille des MCD (diagrammes très larges, à lire en SVG/zoom).
- **Non testé par rendu.** Les sources C4 natives ne sont pas publiées en image : leur mise en page automatique superpose les libellés ; elles sont conservées comme preuve de la tentative de syntaxe C4 native.

### 3.7.2 Limites de l'analyse

1. **Analyse statique.** Aucun test d'exécution, de performance ou de charge n'a été réalisé ici. Les diagrammes décrivent le code au commit `301c129e` ; ils ne prouvent pas un comportement à l'exécution dans toutes les configurations.
2. **Branches non exhaustives.** Les séquences dessinent le chemin nominal et les branches structurantes ; les erreurs réseau, les limites de temps, les comptes multiples, les collections archives seules, les modes expérimentaux et les tests ne sont pas tous représentés. Les citations de code permettent de les retrouver.
3. **Conteneurs logiques.** Le C4 niveau 2 regroupe des modules d'une seule extension JavaScript ; ce n'est pas un découpage en services déployables. Les vues de niveau 3 détaillent ces groupes.
4. **Mémoires dérivées.** Entity-Lore, Living Lore, Story State et StoryArc produisent des données persistées mais reconstructibles / non canoniques ; leur nature est précisée dans la section 10.
5. **Frontière Qdrant.** En TauriTavern, le contrat Similharity est servi dans la WebView puis parle HTTP à Qdrant ; sur une installation SillyTavern avec plugin, la frontière physique diffère. Les diagrammes retiennent la vue TauriTavern et signalent le transport intégré.
6. **C4 natif.** La syntaxe existe et est valide, mais son rendu n'est pas exploitable pour ces graphes denses. La notation C4 en flowchart est employée et documentée en tête de section.
7. **Sources.** Les diagrammes se lisent avec les sources `.mmd` citées et, pour les données, avec la section 10. Les citations de code données dans cette section sont les ancres de vérification.


---

<a id="ch-4"></a>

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


---

<a id="ch-5"></a>

# 5. Extraction et synchronisation EventBase

> **Périmètre de cette section.** La chaîne d'**écriture** d'EventBase : déclencheurs, fenêtrage, construction du prompt, appel LLM, validation et normalisation, embeddings, insertion, mémoire consciente, remplacement/supersession, reprise et profils. La **récupération** des événements, l'injection, le re-rank, le ghosting et Agent Mode sont traités en section 6 ; StoryArc, Story State, Entity-Lore et Living Lore ne sont évoqués ici que comme **consommateurs** de la fin d'un run d'extraction.
>
> **Statuts employés** (voir section 1.5) : **Confirmé** (lisible dans le code, éventuellement couvert par un test ciblé), **À nuancer** (le code confirme une partie de l'affirmation), **Écart** (la documentation promet plus ou autre chose que ce que fait le code), **Non vérifié** (exigerait un fournisseur, un backend ou une mesure réelle).
>
> Commit audité : `301c129e`. Les numéros de ligne sont ceux de ce checkout.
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


---

<a id="ch-6"></a>

# 6. EventBase — récupération, réordonnancement, budget et injection

> **Périmètre de cette section.** Le chemin d'une **réponse** : interception, requête, similarité/BM25/hybride, RRF, re-rank, déduplication, rappel de fils et de dates, budget de scène, formatage, qui injecte quoi, dans quel ordre, avec quels délais et quels replis. Sont audités ici l'Agent Mode, le Summarizer Injection, le Ghosting, les Exact Quotes, Core Facts, Story State, Last retrieval et les **points d'insertion** de StoryArc et de LoreBase. Ne sont pas réaudités : l'extraction EventBase, l'infrastructure d'embeddings/LLM, le détail de StoryArc et celui de LoreBase (autres sections). L'audit a été fait sur le commit `301c129e`.

**Statuts utilisés** (repris de la section 1) :

- **[C] Confirmé** : comportement lisible dans le code et, le plus souvent, couvert par un test ciblé ;
- **[N] À nuancer** : le code confirme une partie de l'affirmation, la formulation du README est plus large ;
- **[É] Écart** : la documentation ou l'interface promet autre chose que ce que fait le code dans les conditions décrites ;
- **[NV] Non vérifié** : nécessiterait un fournisseur réel, une version précise de l'hôte ou une mesure de performance.

**Vérifications exécutées.** Lecture statique de `src/index.js`, `src/features/eventbase/*`, `src/features/vecttauri/*` et `src/shared/*` ; **26 fichiers de tests ciblés, 759 tests réussis, 0 échec** (dont `eventbase-retrieval`, `eventbase-retrieval-dedup`, `eventbase-reply-parallel-bounds`, `eventbase-reply-reads`, `retrieval-past-its-time-limit`, `eventbase-injection-order`, `eventbase-memory-block`, `shared-budget-finalize`, `scene-budget*`, `agent-mode-planner`, `planner-seats-core`, `summarizer-injection`, `story-state`, `eventbase-core-facts`, `exact-quotes*`, `retrieval-trace`, `retrieval-inspector`, `reply-stop`). Aucun appel réel n'a été fait : les tests simulent l'hôte, le backend et les modèles.

---

## 6.0 Résumé

Le manifeste déclare l'intercepteur de génération `vecttauri_rearrangeChat` (`manifest.json:6`), exporté sur `window` par `src/index.js:615-616`. Pour une vraie réponse, il enveloppe le travail dans un signal d'arrêt (`src/index.js:578-582`), puis `prepareReplyMemory` applique éventuellement un **profil mémoire**, planifie un **budget de scène**, lance **LoreBase en parallèle**, exécute la **recherche EventBase** dans une limite de temps, puis trois lectures indépendantes (état de lecture pour le ghosting, Summarizer, Core Facts + Story State), applique le ghosting, finalise le budget partagé et enregistre le rapport de contexte (`src/index.js:585-612`).

Trois constats structurent la lecture :

1. **Le re-rank JS par défaut est une formule pondérée déterministe, pas un cross-encoder ni un LLM** : `cosinus × 0,55 + importance × 0,20 + persistance × 0,15 + fraîcheur × 0,10`, plus ancre et paire, moins une décote d'âge (`src/features/eventbase/eventbase-retrieval.js:44-49,1082-1123`). Aucun autre appel LLM n'est fait dans `retrieveEvents` en dehors du routeur StoryArc ou du planificateur Agent Mode ; les embeddings de requête, eux, restent des appels au fournisseur d'embeddings.
2. **Par défaut, le profil de contexte automatique et le budget de scène sont actifs** (`src/index.js:396-397`), ce qui impose des plafonds par bloc et force le **finalize partagé** même quand les interrupteurs « Shared memory budget » et « Adaptive memory budget » sont sur off (`src/features/eventbase/scene-budget.js:37-41,71-78` ; `src/shared/scene-budget-core.js:40-55`). C'est un point d'interprétation important du README.
3. **Les aperçus (Query Tester, `/vf-search`, outils agent) ne rejouent pas tout le chemin d'une réponse** : ni profil mémoire, ni budget de scène, ni boost de paire, ni finalize partagé (`src/features/diagnostics/query-tester.js:27-33` ; `src/features/eventbase/eventbase-reply.js:78-92`). Ils restent utiles pour la requête et le classement, pas pour prédire le bloc final à l'octet.

---

## 6.1 Concepts d'IA mobilisés

| Concept | Rôle dans la lecture | Réalité du code | Sources |
|---|---|---|---|
| **Requête multi-signaux** | Le dernier message utilisateur et le contexte récent ne disent pas la même chose | `keywordQuery` = dernier message utilisateur nettoyé ; `searchText` = N derniers messages non système, du plus récent au plus ancien | `src/features/eventbase/eventbase-reply.js:52-60` ; `src/features/eventbase/eventbase-workflow.js:1668-1672` |
| **Embedding de requête** | Transformer chaque texte/piece en vecteur, une seule fois par texte | Un vecteur par texte ou pièce, réutilisé par toutes les collections et tous les replis | `src/features/eventbase/eventbase-retrieval.js:950-976` ; `src/features/vector-backend/vector-api.js:904-914` |
| **BM25 / recherche lexicale** | Retrouver un nom rare, un chiffre, une formulation exacte | Sur Standard, EventBase force `keyword_scoring_method: 'bm25'` ; Qdrant utilise un vecteur sparse et RRF natif | `src/features/eventbase/eventbase-search.js:26-32` ; `src/features/vector-backend/vector-api.js:916-1005` |
| **Hybride + RRF** | Fusionner rang vectoriel et rang lexical sans comparer des scores hétérogènes | Client (A2) ou serveur Qdrant (A3) ; RRF par rang ; `weighted` possible en A2 | `src/features/vector-backend/hybrid-search.js:45-103,209-231,278-376` ; `src/features/vector-backend/qdrant.js:1160-1293` |
| **Re-rank pondéré** | Réordonner les candidats selon plusieurs critères | Formule déterministe ; option native Qdrant opt-in ; ni cross-encoder ni LLM | `src/features/eventbase/eventbase-retrieval.js:44-49,881-929,1082-1123` |
| **Diversification par type** | Éviter que six combats prennent les six places | Pénalité progressive par type déjà sélectionné ; rappel de fil/date pour le dernier siège | `src/features/eventbase/event-variety-core.js:13-64` ; `src/features/eventbase/eventbase-scene-recall.js:41-64` |
| **Déduplication** | Éviter le même événement deux fois et les quasi-doublons | Identité, type + Jaccard de personnages + écart de fenêtre, option cosinus ; dédup « déjà dans le contexte » | `src/features/eventbase/eventbase-retrieval.js:344-383,671-702,718-734,1125-1142` |
| **Budgets** | Répartir une fenêtre de contexte limitée entre plusieurs blocs | Estimations à 3 octets/token, cibles en octets, plafonds par bloc, minimums protégés, élagage par préfixe | `src/shared/scene-budget-core.js` ; `src/features/eventbase/eventbase-memory-block.js:234-322` |
| **Planification de requêtes (LLM)** | Agent Mode : un petit LLM écrit 1 à 6 recherches complémentaires | Une passe de planification, fan-out parallèle, 5 sièges additionnels, repli systématique sur la pré-recherche | `src/features/eventbase/agentic-retrieval.js:219-270,306-531` |
| **Routage (LLM)** | StoryArc décide quel type de question mène à un bloc chronologique | Le routeur et les lectures StoryArc sont lancés à côté de la pré-recherche ; aucun planificateur sous ce mode | `src/features/eventbase/agentic-retrieval.js:97-112,124-178` |
| **Injections déterministes** | Éviter d'oublier le récent ou un détail exact | Summarizer (N derniers événements), Exact Quotes (mots exacts, parfois embeddings), Core Facts (épingles), Ghosting | sections 6.11 à 6.14 |
| **Synthèse temporelle (LLM)** | Story State : une note sur la situation présente | Mise à jour incrémentale par le modèle EventBase, garde-fous et empreintes | section 6.15 |
| **Observabilité** | Comprendre pourquoi un souvenir a été retenu ou perdu | Trace en mémoire par chat, statuts, composantes de score, finalisation différée | section 6.16 |

---

## 6.2 Vue d'ensemble

```mermaid
flowchart TD
  ST[SillyTavern : génération] --> IC["vecttauri_rearrangeChat<br/>src/index.js:578-582"]
  IC -->|"master ON et réponse"| STOP["untilReplyStopped<br/>src/shared/reply-stop.js:15-24"]
  IC -->|"quiet ou master OFF"| PR
  STOP --> PR["prepareReplyMemory<br/>src/index.js:585-613"]
  PR --> PROF["profil mémoire + planSceneBudget + withSceneBudget"]
  PR --> LB["prepareLoreBesideRetrieval<br/>(pick LoreBase lancé en parallèle)"]
  LB --> RE["runEventBaseReplyStep<br/>src/features/eventbase/eventbase-reply.js:187-315"]
  RE --> CLR["vider les 5 blocs de prompt"]
  CLR --> Q["buildSearchQuery + keywordQuery<br/>collectionInUse"]
  Q --> SEARCH["runEventBaseRetrieval<br/>runWithinTimeLimit"]
  SEARCH --> TURN{"retrieveEventsForTurn"}
  TURN -->|"plain"| RANK["retrieveEvents<br/>recherche, RRF/BM25, re-rank, dédup, sièges"]
  TURN -->|"Agent Mode"| PLAN["planificateur + fan-out<br/>+ 5 sièges"]
  TURN -->|"StoryArc"| ARC["routeur + recette<br/>(point d'insertion seulement)"]
  RANK --> FMT["formatRetrievedMemories<br/>enrichissements + budget + ordre chronologique"]
  PLAN --> FMT
  ARC --> FMT
  FMT --> SLOT["EVENTBASE_PROMPT_TAG<br/>(provisoire si budget partagé)"]
  RE --> PAR["lectures parallèles : lecture ghosting / Summarizer /<br/>Core Facts + Story State / puis applyGhosting(chat)"]
  PR --> FIN["finalize() du budget partagé<br/>après pick LoreBase et Exact Quotes"]
  SLOT --> FIN
  FIN --> CR["recordMemoryBlocks + logs + rapport de contexte"]
```

Lecture : le chemin vertical est la préparation de la réponse ; le bloc `PAR` ne démarre qu'après la recherche et l'attente de l'auto-sync ; `FIN` ne vient qu'après le pick LoreBase et les Exact Quotes.

```mermaid
sequenceDiagram
    participant ST as SillyTavern
    participant I as src/index.js
    participant LB as LoreBase (pick)
    participant R as runEventBaseReplyStep
    participant S as Recherche EventBase
    ST->>I: vecttauri_rearrangeChat(chat, contextSize, type)
    I->>I: isReply ? untilReplyStopped : signal nul
    I->>LB: prepareLoreForReply (début, concurrent)
    I->>R: runEventBaseReplyStep
    R->>R: vider slots, gardes, purge fin supprimée, requête
    opt ghosting actif
        R->>R: runAutoSyncBeforeReply (concurrent avec la recherche)
    end
    R->>S: runWithinTimeLimit (limite = base + extras Agent/StoryArc)
    S-->>R: events + debug (+ prepare du bloc)
    R->>R: attendre l'auto-sync (≤ Retrieval timeout)
    par lectures indépendantes (même limite de base)
        R->>R: lecture des fenêtres pour ghosting
        R->>R: Summarizer Injection
        R->>R: Core Facts + Story State
    end
    R->>R: applyGhosting(chat)
    R-->>I: prepared { finalize, recapIds, pinnedIds }
    I->>LB: attendre le pick, puis beforeHold → Exact Quotes
    I->>I: finalize() : re-formatage avec les octets réservés
    I->>I: recordMemoryBlocks + rapport
```

---

## 6.3 Ordre d'exécution exact (réponse)

Les étapes **E1–E18** sont dans l'ordre réel. Les mentions « en parallèle » indiquent une absence d'`await` avant le lancement. Chaque étape indique son échec et son repli.

1. **E1 — Interception.** SillyTavern requête l'intercepteur après les commandes et jamais sur un dry-run (commentaire d'entrée, `src/index.js:572-578`). `isReply = isVectFoxEnabled(settings) && !isQuietPrompt(type, lastGenerationPastCommands())` (`src/index.js:579`). Un prompt « quiet » qui n'est pas quiet-to-loud n'est pas une réponse (`src/shared/last-generation-core.js:30-42`).
2. **E2 — Signal d'arrêt.** Si `isReply`, `untilReplyStopped` crée un `AbortController`, écoute `GENERATION_STOPPED` et n'aborte que si la génération en cours est toujours celle du départ ; le listener est retiré à la fin, même en erreur (`src/shared/reply-stop.js:15-24` ; `tests/reply-stop.test.js:28-48`). Sinon le signal est nul.
3. **E3 — Ticket, profil mémoire.** `startContextReport(itemizedPrompts)` ouvre le rapport (`src/index.js:586`). Pour une réponse et s'il existe des profils, `applyMemoryProfile` choisit le premier profil applicable (personnage unique d'abord, puis livres) ; seuls les champs de la liste blanche sont copiés (`src/index.js:589-595` ; `src/shared/memory-profiles.js:1-38`). Une erreur de lecture retombe sur les réglages globaux avec un avertissement.
4. **E4 — Budget de scène.** `planSceneBudget(preferences, contextSize)` : sans fenêtre valide, `null` ; sinon budget de scène (signaux + part de la fenêtre) et/ou profil de contexte automatique ; `withSceneBudget` produit une **copie** portant `_sceneBudget`, force `eventbase_shared_budget` si `allocate` est vrai, sinon force le budget adaptatif si ni partagé ni adaptatif (`src/index.js:596-598` ; `src/features/eventbase/scene-budget.js:37-78`).
5. **E5 — LoreBase en parallèle.** `prepareLoreBesideRetrieval` vide d'abord la sélection tenue pour le scan précédent, lance le pick LoreBase, puis exécute le callback de récupération ; le pick et la récupération courent ensemble (`src/index.js:605-607` ; `src/features/lorebase/lorebase-reply.js:748-768`).
6. **E6 — Vider les blocs.** `runEventBaseReplyStep` vide les cinq emplacements (`EventBase`, `Core Facts`, `Story State`, `Summarizer`, `Exact Quotes`) avant toute sortie, pour ne jamais renvoyer la mémoire du tour précédent (`src/features/eventbase/eventbase-reply.js:112-124,189`).
7. **E7 — Gardes.** Retour immédiat sans injection pour : prompt non quiet, master switch off, pas de chat ou tableau `chat` invalide, et `chat.length < min_chat_length` (`src/features/eventbase/eventbase-reply.js:190-212`). `min_chat_length` vaut 0 par défaut (`src/index.js:205`).
8. **E8 — Requête et collection.** La recherche n'est construite que si `should_search_eventbase_on_reply !== false` (défaut `true`, `src/index.js:208`) : `queryText = buildSearchQuery(chat, settings)` ; sinon chaîne vide et **aucun bloc mémoire EventBase** (`src/features/eventbase/eventbase-reply.js:214-217`). `buildSearchQuery` garde les `settings.query` derniers messages non système, du plus récent au plus ancien, applique `substituteParams` puis `cleanText`, et joint par `\n` (`src/features/eventbase/eventbase-reply.js:52-60` ; défaut `query: 2`, `src/index.js:216`). `collectionInUse(settings)` est résolu une fois ; sans collection, un toast rouge nomme les lecteurs actifs (`src/features/eventbase/eventbase-reply.js:219-220,101-110`).
9. **E9 — Purge de fin supprimée.** `await purgeDeletedTailEventsBeforeReply(settings, inUse, retrievalTimeoutMs)` s'exécute **avant** la recherche, avec `settledUnlessAborted` : une suppression de fin de chat ne doit pas être retrouvée par la recherche juste après un renvoi (`src/features/eventbase/eventbase-reply.js:225-229` ; `src/features/eventbase/eventbase-chat-sync.js:245-275`). Au-delà de sa limite, la purge continue en arrière-plan et la réponse part.
10. **E10 — Auto-sync avant réponse.** Si le ghosting est actif (`eventbase_ghost_enabled && summarizer_injection_enabled && !branch_isolation`, `src/features/eventbase/summarizer-injection.js:153-155`), `runAutoSyncBeforeReply(settings, retrievalTimeoutMs)` est **lancé sans être attendu** ; il court pendant la recherche (E11) et sera attendu en E12 (`src/features/eventbase/eventbase-reply.js:230` ; `src/features/eventbase/eventbase-chat-sync.js:554-574`). Sans ghosting, la variable vaut `null`.
11. **E11 — Recherche EventBase.** Si `queryText` est non vide, `runWithinTimeLimit(run => runEventBaseRetrieval(...), ...)` s'exécute avec `timeLimitMs = resolveEventBaseRetrievalTimeoutMs(settings)` (`src/features/eventbase/eventbase-reply.js:232-246`). La limite base vaut 15 000 ms par défaut, bornée 3 000–120 000 ms ; Agent Mode ajoute planificateur + recherche, StoryArc ajoute 3 × planificateur + recherche (`src/shared/retrieval-budget.js:82-89,183-188,197-199` ; `src/shared/constants.js:60-106`). À l'intérieur : recherche des archives, puis `retrieveEventsForTurn` (pré-recherche, éventuellement Agent Mode ou StoryArc), filtres, re-rank, dédup, sièges, trace provisoire, formatage, placement du bloc provisoire. Un dépassement ou une erreur d'étape termine le run ; `runWithinTimeLimit` journalise et signale, mais **ne fait jamais échouer la génération** (`src/shared/timed-run.js:475-491`). Un run terminé annule ses requêtes et un résultat tardif ne publie rien (`src/features/eventbase/eventbase-workflow.js:1835-1841` ; `tests/retrieval-past-its-time-limit.test.js`).
12. **E12 — Attente de l'auto-sync.** `await settledUnlessAborted(autoSyncBeforeReply, signal)` : on attend son run (limité par le Retrieval timeout) sauf arrêt utilisateur ; puis vérification `signal?.aborted` (`src/features/eventbase/eventbase-reply.js:248-250`). Un échec ou un dépassement laisse la réponse continuer (les messages non lus restent dans le prompt).
13. **E13 — Trois lectures indépendantes.** Elles sont **toutes lancées avant d'attendre la première** (`src/features/eventbase/eventbase-reply.js:252-283` ; test `tests/eventbase-reply-parallel-bounds.test.js:124-150`) :
    - **Ghosting** : `loadMessagesReadForGhosting` dans un run de base ; la promesse `isMessageReadToBe` enchaîne la lecture de l'état des fenêtres (`messagesReadForGhosting`) une fois le listing résolu ;
    - **Summarizer** : `runSummarizerInjection(settings, inUse, run)` ;
    - **Core Facts + Story State** : seulement si `!eventbase_branch_isolation` et (`eventbase_core_facts_max > 0` ou `story_state_enabled`) ; `runStoryStateInjection` est appelée de façon synchrone, puis `fetchCoreFacts` est une étape de base de données. Chaque run a pour limite le **Retrieval timeout de base**, sans les extras Agent Mode/StoryArc (`src/features/eventbase/eventbase-reply.js:225,256-281`). L'échec d'une lecture n'empêche pas les autres ; un dépassement du listing ghosting laisse le tour se rabattre sur le registre de fenêtres.
14. **E14 — Application du ghosting.** Une fois les trois promesses et la lecture d'état résolues, `applyGhosting(chat, settings, inUse, isMessageRead)` retire les messages lus de la copie de prompt, sauf en isolation de branche (`src/features/eventbase/eventbase-reply.js:283-290`). Le chat stocké n'est pas modifié.
15. **E15 — Enregistrement des Exact Quotes.** Si `queryText` existe et `eventbase_exact_quotes === true` (défaut `true`, `src/index.js:401`), `onQuoting` fournit au préparateur une closure qui appellera `injectExactQuotes(chat, settings, inUse, contextSize, { loreText, signal })` (`src/features/eventbase/eventbase-reply.js:292-300`). Rien n'est exécuté à ce stade.
16. **E16 — Fin de la préparation parallèle.** Dans le `finally` de `prepareLoreBesideRetrieval`, la promesse du pick LoreBase est attendue ; si le signal n'est pas avorté, `beforeHold()` exécute les Exact Quotes avec le texte de lore ; puis les picks LoreBase sont tenus pour le scan World Info et le nombre d'octets de lore est renvoyé (`src/features/lorebase/lorebase-reply.js:765-768`). Si l'utilisateur a arrêté, rien n'est tenu et la réponse ne part pas.
17. **E17 — Finalize du budget partagé.** De retour dans `prepareReplyMemory`, si la préparation a renvoyé un `finalize` (cas du budget partagé), il est appelé avec `prepared` et `loreBytes` (`src/index.js:608-609`). Il vérifie que le slot EventBase n'a pas été remplacé et que le chat n'a pas changé, calcule les octets réservés (lore + préfixe/suffixe + `Core Facts`, `Story State`, `Summarizer`, `Exact Quotes`), **reformate** le bloc avec cette place restante, le replace si le texte a changé, finalise la trace, notifie les événements retenus et affiche le toast (`src/features/eventbase/eventbase-workflow.js:1925-1941`). Sans budget partagé, le bloc était déjà définitif à l'étape E11 ; `onSelected` est appelé après placement (`src/features/eventbase/eventbase-workflow.js:1921-1923,1944`).
18. **E18 — Rapport et clôture.** `recordMemoryBlocks(ticket, extension_prompts, contextSize, loreBytes, selectedEvents, eventbase_compress_lore === true, replySettings)` calcule les tailles des six blocs et le bilan mémoire ; les lignes de budget sont journalisées ; l'aperçu mémoire éventuel est affiché (`src/index.js:610-612` ; `src/shared/context-report.js:67-100,209-230`). À `GENERATION_ENDED`, `finishContextReport` fige le rapport de la réponse précédente, qui servira de base au budget de scène du tour suivant ; `CHAT_CHANGED` le vide (`src/index.js:986-987`). Une suppression de message appelle `rewindStoryState` avant le debounce auto-sync (`src/index.js:989`).

**Preview memory before replies** (`eventbase_preview_memory`, désactivé par défaut) s'insère ici : quand il est actif, `previewMemory` affiche les textes déjà préparés (EventBase, récapitulatif, Core Facts, Story State, LoreBase, citations exactes) dans une fenêtre, et la génération ne reprend qu'à sa fermeture. Les appels de recherche, de lore et d'embeddings ont déjà eu lieu ; l'hôte peut encore modifier le prompt lors du scan World Info (`src/shared/memory-preview.js:1-21` ; `src/index.js:599-612` ; `README.md:578`).

**Ce qui attend quoi (vue concise).** LoreBase démarre en E5 et n'est attendu qu'en E16. L'auto-sync démarre en E10 et n'est attendu qu'en E12. La recherche (E11) n'attend ni l'un ni l'autre. Les trois lectures E13 ne commencent qu'après E12. Le ghosting (E14) n'est appliqué qu'après E13. Les Exact Quotes (E16) ne s'exécutent qu'après la recherche et le pick LoreBase. Le finalize (E17) n'arrive qu'après les Exact Quotes. Le `recordMemoryBlocks` (E18) est postérieur à tout.

**Ce que la limite de temps recouvre exactement.** Le run EventBase est le seul à recevoir les extras Agent Mode/StoryArc. Le budget de base (15 s par défaut) s'applique aussi au listing ghosting, au Summarizer, à Core Facts, à la purge de fin supprimée et à l'auto-sync avant réponse. Les Exact Quotes ont leur propre limite de `min(5 000 ms, Retrieval timeout)` (`src/features/eventbase/exact-quotes.js:27-29,40-58`). L'appel de mise à jour Story State déclenché par un run d'extraction n'est pas attendu par la réponse (hook lancé sans `await` à `src/features/eventbase/eventbase-workflow.js:675-680`).

---

## 6.4 Requête, pièces et profils

- **Texte long vs message ciblé.** `buildSearchQuery` forme le texte de contexte ; `lastUserMessage` (dernier message non système `is_user`) fournit `keywordQuery`, nettoyé par `cleanText` sans `substituteParams`, contrairement à `searchText` (`src/features/eventbase/eventbase-workflow.js:1668-1672` ; `src/features/eventbase/eventbase-reply.js:52-60`). C'est un léger écart de normalisation [C], sans effet sur le classement lorsque le message ne contient pas de macro.
- **Double requête.** `searchedTexts = [keywordQuery, searchText]` filtré des vides et des doublons exacts ; si les deux diffèrent, `dualQuery` est vrai (`src/features/eventbase/eventbase-retrieval.js:950-954`). L'événement est fusionné par identité en gardant la meilleure similarité (`:1019-1021`). Aucune **reformulation LLM** n'existe dans le chemin ordinaire : seuls Agent Mode (section 6.9) et StoryArc (section 6.10) ajoutent des requêtes.
- **Découpage des pièces.** Chaque texte est coupé selon la taille de pièce du fournisseur d'embeddings (`src/features/embedding/search-pieces.js:21-32`) puis plafonné par `eventbase_max_search_pieces` (défaut 4, au moins 1) ; au-delà, l'échantillonnage conserve des pièces régulièrement espacées, pas seulement le début (`src/features/eventbase/eventbase-retrieval.js:385-440`). Le README donne 1–16 comme bornes d'interface (`README.md:442`) ; le code ne borne que le minimum (`src/features/eventbase/eventbase-retrieval.js:394-397`). [N]
- **Embedding unique.** Les textes uniques (messages + pièces) sont dédupliqués puis embarqués une seule fois par texte ; le même vecteur alimente toutes les collections et les replis (`src/features/eventbase/eventbase-retrieval.js:954,966-976`). Pour les archives, l'échec d'embedding d'une pièce ne coûte que cette pièce (`:467-495`).
- **Profils mémoire.** `applyMemoryProfile` ne touche qu'à des préférences de récupération (nombre d'événements, importance minimale, profil de contexte, budget de scène, partage, hints, rappels, Exact Quotes, compression StoryArc) ; jamais aux fournisseurs, modèles ou collections (`src/shared/memory-profiles.js:1-16`). Le personnage n'est considéré que s'il est seul ; sinon seuls les livres s'appliquent, et le premier profil trouvé gagne (`src/shared/memory-profiles.js:23-38`). Il n'est appliqué **qu'à une vraie réponse**, pas aux aperçus (`src/index.js:589-591`).
- **Recherche coupée.** `should_search_eventbase_on_reply` off vide le bloc EventBase et arrête aussi les Exact Quotes (leur condition exige un `queryText` non vide) ; Summarizer, Core Facts, Story State et Ghosting gardent leurs propres interrupteurs (`src/features/eventbase/eventbase-reply.js:214-217,292`). Le README ne cite pas Exact Quotes dans la liste des fonctions qui continuent (`README.md:436`) ; rien d'illogique, mais l'omission peut être lue comme une exception. [N]

---

## 6.5 Collections, recherche et fusion

**Collections lues.** `searchedCollectionsOf` prend la collection en usage (non mise en pause), les collections d'autres chats verrouillées ici, et les archives verrouillées ici ; en isolation de branche, seule la collection du chat est lue (`src/features/eventbase/eventbase-workflow.js:1548-1567`). Une StoryArc lue par ce mode ne lit que la collection en usage (`:1730-1731`). Sans collection vivante ni archive, la fonction vide le bloc et s'arrête (`:1651-1656`).

**Boucle de recherche.**

| Élément | Comportement | Sources |
|---|---|---|
| `topK` de recherche | `(eventbase_retrieval_top_k || 8) * 2` (suroffre pour le re-rank) ; `finalTopK` = réglage ou 8 ; défaut d'installation 10 | `src/features/eventbase/eventbase-retrieval.js:868,1181` ; `src/index.js:387` |
| Texte multi-pièces | `keywordQuery` et `searchText` coupés, dédupliqués, puis chacun embarqué une fois | `src/features/eventbase/eventbase-retrieval.js:950-976` |
| Standard (A1) | Requête dense avec suroffre, puis `scoreResults` applique BM25 et garde `topK` ; pas de fusion hybride pour EventBase car `eventbase-search.js` force `bm25` | `src/features/eventbase/eventbase-search.js:26-32` ; `src/features/vector-backend/vector-api.js:950-960,1009-1038` |
| Standard (A2) | Fusion RRF ou pondérée côté navigateur, disponible via `keyword_scoring_method: 'hybrid'` ; le README indique qu'EventBase reste en A1 sur Standard | `src/features/vector-backend/hybrid-search.js:45-103,209-231,278-376` ; `README.md:147` |
| Qdrant (A3) | Hybride natif dense + sparse fusionné par RRF sur le serveur Qdrant ; la requête renvoie l'ordre RRF et une similarité cosinus en `score` (via une lecture dense parallèle) | `src/features/vector-backend/qdrant.js:1160-1207,1275-1286` ; `src/features/vector-backend/vector-api.js:843-846,916-939` |
| Chevauchement Qdrant/Standard | La résolution se fait par collection ; mais l'activation d'Agent Mode, du re-rank natif et des extras de budget teste le **backend global** `settings.vector_backend === 'qdrant'`, pas le backend de la collection | `src/features/eventbase/agentic-retrieval.js:107-110` ; `src/features/eventbase/eventbase-retrieval.js:881-885` ; `src/shared/retrieval-budget.js:184-187` ; `src/features/eventbase/eventbase-search.js:47-49` |
| Seuil de similarité | Standard l'applique dans la requête ; Qdrant filtre après la recherche ; en re-rank natif, une recherche dense `topK × 4` fournit la similarité et les événements sous le seuil sont retirés | `src/features/eventbase/eventbase-search.js:97-111,124-133` ; `src/features/eventbase/eventbase-retrieval.js:236-258` |
| Importance minimale | Filtre JS, défaut 1 ; les candidats `_rerankApplied` sont déjà filtrés côté formule ; une importance absente passe (backend natif sans métadonnées) | `src/features/eventbase/eventbase-retrieval.js:869,1051-1058` ; `src/index.js:388` |
| Isolation de branche | Filtre les candidats par `currentMemory(sourceChat, frames)` et désactive Agent Mode/StoryArc | `src/features/eventbase/eventbase-retrieval.js:1037-1040` ; `src/features/eventbase/agentic-retrieval.js:99-100` |
| Archives | Recherchées à part, en parallèle, par pièces et par collection ; un échec de pièce ou d'archive est journalisé et la recherche continue | `src/features/eventbase/eventbase-retrieval.js:464-497` |

**BM25, RRF et Qdrant natif, sans surinterprétation.** Sur Standard, BM25 n'entre pas dans la formule finale : il réordonne les candidats d'une sur-offre ou sert de signal lexical préalable ; la formule de re-rank ne lit que le cosinus, l'importance, la persistance et la fraîcheur (plus ancre et paire). Sur Qdrant, le sparse et le RRF décident l'**ordre et l'appartenance** au lot `topK` ; le re-rank JS réordonne ensuite le lot. La phrase du README « chaque recherche combine similarité, BM25, filtres et re-rank pondéré » décrit donc la chaîne, pas une somme unique (`README.md:121-126`). [N]

**Re-rank natif Qdrant (option).** Il est activé seulement si le backend global est `qdrant`, `hybrid_native_prefer !== false` et `eventbase_native_rerank === true` (off par défaut, `src/index.js:483` ; `src/features/eventbase/eventbase-retrieval.js:881-886`). Les paramètres envoyés sont les poids normalisés, `chatLength`, `halfLife`, `minImportance`, le seuil de visibilité et le flag de dédup de contexte ; **aucun facteur d'échelle RRF n'est envoyé** (`:918-929`). Le chemin `hybridQueryWithRerank` peut retomber sur un hybride simple, et `_runOneLiveQuery` retombe sur `searchEventCollection` si le backend ne fournit pas la méthode ou échoue ; le JavaScript compare, en mode `rerank`, le chemin natif et le chemin JS en parallèle, sans que le résultat de comparaison sorte du helper (`:205-312` ; `src/features/vector-backend/qdrant.js:1323-1409`).

**Réutilisation de recherche.** Un swipe ou une régénération peut réutiliser la recherche de la dernière réponse si la clé est identique : UUID, empreinte des messages, textes de recherche, collections dans leur rôle, réglages scalaires (`src/shared/eventbase-search-reuse.js:31-80`). La durée de vie est de 5 minutes ; un échec interdit la conservation ; toute écriture, épingle, suppression ou fusion d'entités l'oublie (`src/features/eventbase/eventbase-workflow.js:1686-1705,1845` ; `src/shared/eventbase-search-reuse.js:17,82-114`). Un aperçu peut réutiliser la recherche de la dernière réponse mais n'en conserve jamais une (`:1792`).

**Pannes.** Une erreur d'embedding d'un texte vivant ou de recherche de la collection du chat **termine le run** (`ON_STEP_FAILURE.endRun`) ; l'échec d'une collection d'un autre chat ou d'une archive est compté et laisse les autres résultats (`src/features/eventbase/eventbase-retrieval.js:966-1024`). Le run terminé annule ses requêtes ; le message final nomme l'étape en cours (`src/shared/timed-run.js:359-383,475-491`). Les échecs non bloquants alimentent `failedSearchCount` et `searchFailureMessage` ; une erreur de configuration de modèle déclenche en plus la notification collante (`src/features/eventbase/eventbase-workflow.js:1830-1845`).

---

## 6.6 Re-rank, filtres, déduplication et enrichissements non-LLM

### 6.6.1 La formule de re-rank JS (pas un cross-encoder)

Poids par défaut : **cosinus 0,55, importance 0,20, persistance 0,15, fraîcheur 0,10** (`src/features/eventbase/eventbase-retrieval.js:44-49` ; `src/index.js:444-447`). Ils sont normalisés pour totaliser 1 ; si le backend Standard n'a pas le plugin Similharity, le poids cosinus est forcé à 0 et sa part est redistribuée (`src/features/eventbase/eventbase-retrieval.js:137-146,897-913`). Score JS :

`w.cos × similarité + w.imp × (importance/10) + w.persist × (should_persist?1:0) + w.rec × 0,5^(âge/demi-vie) + bonus ancre + bonus paire − décote d'âge`.

La fraîcheur utilise `âge = chatLength − source_window_end` et `demi-vie = max(40, 0,20 × chatLength)` (`:121-130`) ; la décote d'âge des souvenirs lointains, elle, utilise un âge distinct, `chatLength − 1 − source_window_end`, dans `src/features/eventbase/memory-tiers.js:34-42`. En chemin natif, la formule Qdrant se substitue aux quatre termes et seuls l'ancre et la paire s'ajoutent (`:1086-1094`). Il n'y a **aucun cross-encoder neural, aucun LLM de reclassement** dans `retrieveEvents` : les seuls appels LLM du tour sont le routeur StoryArc et/ou le planificateur Agent Mode. Les tests couvrent la coercition des poids et le chemin de dédup (`tests/eventbase-retrieval.test.js:468-469` ; `tests/eventbase-retrieval-dedup.test.js`). [C]

### 6.6.2 Tableau des mécanismes de classement, diversification et enrichissement

| Mécanisme | Moment | Règle | Réglage / défaut | Sources |
|---|---|---|---|---|
| **Bonus d'ancre** | E11, score de chaque candidat | Un mot-clé de l'événement (≥ 2 caractères) est inclus dans le dernier message utilisateur ; ajout additif identique sur chemin JS et formule native | `eventbase_anchor_boost`, 0,20, borné 0–0,5 | `src/features/eventbase/eventbase-retrieval.js:152-173,1078-1094` ; `src/index.js:454` |
| **Bonus de paire** | E11, après normalisation des poids | En tête-à-tête (budget de scène), +0,10 si l'événement nomme les deux personnages, +0,20 pour les types relationnels (`relationship_change`, `promise_or_oath`, `betrayal`, `revelation`, `dialogue_significant`) | `_sceneBudget.pair` ; actif seulement en réponse avec budget de scène ; absent des aperçus | `src/shared/scene-budget-core.js:57-61,188-194` ; `src/features/eventbase/eventbase-retrieval.js:1080-1084` |
| **Memory tiers** | Lecture pour la décote ; étiquette au formatage | `permanent` si `should_persist` ou importance ≥ 9 ; sinon `immediate` (âge ≤ 12), `recent` (≤ 120), `distant` | `eventbase_memory_tiers`, `true` | `src/features/eventbase/memory-tiers.js:26-31` ; `src/index.js:408` |
| **Décote d'âge** | E11, après le score, avant tri | Seulement pour un événement `distant`, sans fil ouvert ni évolution : `0,25 × (âge−120)/(âge−120+600) × (1−importance/9) × (1−similarité/0,85)` ; soustraite du score final | Même interrupteur ; seulement collection du chat et tableau de chat disponible | `src/features/eventbase/memory-tiers.js:34-40` ; `src/features/eventbase/eventbase-retrieval.js:1114-1122` |
| **Consolidation des copies verbatim** | Formatage (E11 puis E17 si budget partagé), avant les liens `updates` | Supprime les copies strictement équivalentes dont les fenêtres se recouvrent ; épargne persistant, importance ≥ 9, public privé, évolution, fils ouverts/résolus, liens StoryArc, événements édités et états non observés | `eventbase_consolidate_memories`, `true` ; ignoré pour StoryArc et en isolation de branche | `src/features/eventbase/memory-tiers.js:56-78` ; `src/features/eventbase/eventbase-memory-block.js:74` ; `src/index.js:409` |
| **Dédup d'identité** | E11, fusion des recherches | Même `event_id`, sinon même `_hash` ; garde la copie de meilleure similarité brute | Toujours | `src/features/eventbase/eventbase-retrieval.js:344-383,1019-1021,1029-1035` |
| **Dédup de quasi-doublons** | E11, après tri, avant la dédup de contexte | Même `event_type` (casse/accents repliés), Jaccard des personnages ≥ 0,60 (alias StoryArc résolus), écart de fenêtres `< eventbase_dedup_window_gap` ; échappement si similarité brute ≥ 0,75 (hors formule) ; option cosinus des vecteurs stockés | `dedup_window_gap` 10 ; `dedup_content_similarity` 0 (off) ; `eventbase_consolidate` non concerné | `src/features/eventbase/eventbase-retrieval.js:505-528,579-702,1125-1142` ; `src/index.js:459-464` |
| **Dédup « déjà dans le contexte »** | E11, avant la dédup Core Facts | Retire les événements dont `source_window_end` est dans les N derniers messages ; les événements `_rerankApplied` ne sont pas refiltrés (filtre déjà côté formule) ; sauté si verrouillage croisé | `deduplication_depth`, 0 | `src/features/eventbase/eventbase-retrieval.js:718-734,1144-1149` ; `src/index.js:225` |
| **Recall de fil ou de date** | E11, après la variété | Réservé au **dernier siège** d'une réponse avec au moins 2 résultats ; date unique (`AAAA-MM-JJ`) prioritaire, sinon fil ouvert distinctif ; événement de la collection du chat, non privé, déjà candidat | `eventbase_thread_recall` et `eventbase_date_recall`, `true` | `src/features/eventbase/eventbase-scene-recall.js:9-64` ; `src/features/eventbase/eventbase-retrieval.js:1184-1193` ; `src/index.js:399-400` |
| **Variété par type** | E11, remplissage des `finalTopK` sièges | Chaque répétition d'un type déjà assis retire une part du score : `score − |score| × (1 − (1−force)^répétitions)` ; remise dans l'ordre d'entrée après sélection | `eventbase_event_variety`, 0,15, borné 0–0,5 | `src/features/eventbase/event-variety-core.js:13-64` ; `src/index.js:467` |
| **Dédup Core Facts** | E11, après la dédup de contexte | Retire les épinglés déjà envoyés dans leur bloc ; les épinglés retirés par la part `pins` n'entrent pas dans cet ensemble | `eventbase_core_facts_max` > 0 ; collection du chat uniquement | `src/features/eventbase/eventbase-retrieval.js:1151-1180` ; `src/features/collections/eventbase-pins.js:127-137` |
| **Liens `updates`** | Formatage | Tire le remplaçant le plus récent dans le bloc simple (chaîne ≤ 6, ≤ 8 ajouts, puits de 64), ou marque l'ancien ; en StoryArc, marque seulement et met le résumé | Toujours, sans appel modèle ; dans le budget, les remplaçants requis sont conservés avec le siège de rappel | `src/features/eventbase/eventbase-updates-core.js:20-24,226-234` ; `src/features/eventbase/eventbase-memory-block.js:77-104,269-304` |
| **State hints** | Formatage (après sélection), poids sur les octets | Ajoute des indices d'état, d'évolution (2 max), de possession, de relation ; `withThreadStatus` expose les fils ; un indice social supplémentaire par événement (4 max par bloc) | `eventbase_state_hints`, `true` ; `eventbase_character_evolution`, `true` | `src/features/eventbase/eventbase-memory-block.js:112-149` ; `src/index.js:403-404` |
| **Presence hints** | Formatage ; nécessite les 4 derniers messages et la collection du chat | Marque les personnages présents qui peuvent ignorer l'événement ; le bloc `scene` est construit au E11 à partir des 4 derniers messages non système | `eventbase_presence_hints`, `true` ; ignoré si pas de collection propre | `src/features/eventbase/eventbase-workflow.js:1570-1571,1864-1881` ; `src/features/eventbase/eventbase-memory-block.js:105-111` ; `src/index.js:419` |
| **Sensory memory** | Formatage | Ajoute `sensory_detail`/`habit` pour un événement observé sans public privé | `eventbase_sensory_memory`, `false` | `src/features/eventbase/memory-tiers.js:42-50` ; `src/features/eventbase/eventbase-memory-block.js:133-140` |
| **Indices de fraîcheur / audience / fils** | Formatage | `changed_since`, `not_present`, `thread_status`, `informed_characters`, `informedLater`, `superseded_by`, `updates`, `memory tier` | `eventbase_version_labels`, `true` (interrupteur UI « Mark outdated events ») ; `_informedLater` seulement collection propre | `src/features/eventbase/eventbase-memory-block.js:94-149,225-232` ; `src/shared/eventbase-injection-core.js:197-232` |

**Deux chaînes à ne pas confondre.** La dédup de quasi-doublons (Jaccard/cosinus) et la consolidation des copies verbatim ne se produisent pas au même moment : la première filtre les **candidats** avant le choix des sièges ; la seconde enlève des **copies** après le choix, dans le formateur, et peut donc réduire le nombre d'événements sans réattribuer de sièges. De même, la variété et le recall de fil/date agissent sur les sièges, tandis que les state hints, presence hints, changed_since et informations d'audience sont **postérieurs** à la récupération et n'influencent que le texte et le budget. [C]

**Vérification.** Les tests couvrent la dédup par identité, par quasi-doublon, l'échappement par similarité brute, le seuil cosinus optionnel, la variété, les liens `updates`, et les cas de budget (`tests/eventbase-retrieval-dedup.test.js` ; `tests/event-variety-core.test.js` ; `tests/eventbase-updates-recall.test.js` ; `tests/eventbase-memory-block.test.js`).

---

## 6.7 Budgets, plafonds et finalisation partagée

**Trois niveaux qui se superposent.**

1. **Budget de scène** (`eventbase_scene_budget`, `true` par défaut) : sans fenêtre valide, `null` ; sinon `fixedTokens(contextReport(), {blocksInHistory: position === IN_CHAT})`, base = `min(15 % de la fenêtre, 40 % de la place libre)`, signaux de scène (rappel explicite, retour après 20 messages, lieu nouveau, tête-à-tête, groupe) qui donnent un facteur 0,5–1,5 et un profil ; les parts par type de scène sont dans `BLOCK_SHARES` (`src/features/eventbase/scene-budget.js:37-63` ; `src/shared/scene-budget-core.js:22-32,57-71,94-137`). Le budget de scène n'utilise aucun modèle ; il lit le rapport de la **réponse précédente** (`src/features/eventbase/scene-budget.js:1-5,45-47` ; `src/index.js:986-987`).
2. **Profil de contexte automatique** (`eventbase_context_profile`, `true` par défaut) : choisit le profil le plus proche de la fenêtre d'entrée (8k à 1M), applique `min(cible du profil, cap de scène s'il existe)` par bloc, met `allocate: true` et un total ; le total du profil peut être réduit par celui de la scène (`src/shared/scene-budget-core.js:22-32,40-55`). `planSceneBudget` l'applique même si le budget de scène est désactivé (`src/features/eventbase/scene-budget.js:37-41`).
3. **Budget partagé / adaptatif.** `withSceneBudget` force `eventbase_shared_budget: true` dès que le budget alloué est actif ; sans lui, il force le budget adaptatif si le partagé et l'adaptatif sont tous deux off (`src/features/eventbase/scene-budget.js:71-78`). Le budget adaptatif vise 8 % du contexte, plafonné à 3 500 tokens ; le partagé vise 15 % du contexte (`src/shared/scene-budget-core.js:16-17,150-168` ; `README.md:551-552`).

**Conséquence par défaut [C] :** pour une fenêtre d'entrée valide, avec `eventbase_context_profile: true` et `eventbase_scene_budget: true` (`src/index.js:396-397`), le budget renvoyé par `planSceneBudget` est un profil de contexte avec `allocate: true` ; `withSceneBudget` met donc `eventbase_shared_budget: true`. Le finalize partagé, ses re-formatages et la dédup « récap/épingles » s'exécutent **même avec les interrupteurs partagé et adaptatif sur off**. L'interface et le README présentent ces interrupteurs comme facultatifs (`README.md:547`), ce qui reste vrai pour les interrupteurs mais pas pour l'effet pratique du finalize. Le test de profils vérifie que `withSceneBudget(settings, budget).eventbase_shared_budget` vaut `true` (`tests/scene-budget.test.js:216-227`).

**Répartition et élagage.** Le formateur calcule une limite locale (part EventBase, ou cible adaptative 8 %) et une limite partagée (total de scène, ou 15 %) ; il calcule les octets UTF-8 du texte complet, puis, si le texte dépasse, cherche par dichotomie un **préfixe** d'événements qui tient, en conservant le premier événement (minimum protégé), l'éventuel siège de rappel réservé et la chaîne de remplaçants requise (`src/features/eventbase/eventbase-memory-block.js:234-322`). Un événement seul qui dépasse la cible est quand même gardé et le dépassement est marqué `protectedOverBytes`. Le budget renvoyé est utilisé par la trace et le rapport (`src/features/eventbase/eventbase-memory-block.js:249-259,319-322`). Un fort `topSimilarity` (≥ 0,75) ajoute un pas de facteur à la part EventBase, sans dépasser le plafond du facteur (`src/shared/scene-budget-core.js:14-17,158-168` ; `tests/scene-budget-core.test.js:57-69`).

**Plafonds des autres blocs.** Le **récapitulatif** (Summarizer) reçoit une limite de caractères (10 000 par défaut) et, si un partage de scène existe, une part `recap` en octets ; le plus récent reste entier si sa part est dépassée (`src/features/eventbase/summarizer-injection.js:509-538,558-596`). Les **Core Facts** sont limités par `eventbase_core_facts_max` (0–30) et, si une part `pins` existe, tronqués par la fin du bloc (`src/features/vecttauri/eventbase-core-facts.js:41-43,112-116` ; `src/features/eventbase/eventbase-reply.js:148-166`). **Story State** est limité par `story_state_max_chars` (2 000) et par la part `state`, wrapper compris (`src/features/vecttauri/story-state.js:1073-1114`). **StoryArc** n'a pas de part propre : il reçoit la part EventBase ou le reste du budget partagé, par lignes entières (`src/features/eventbase/eventbase-memory-block.js:26-52` ; `README.md:556`). **LoreBase** est plafonné par `capLoreTokens` (`src/shared/scene-budget-core.js:169-179`). Les Exact Quotes n'ont pas de part dédiée mais leurs octets entrent dans le total du finalize (`src/features/eventbase/eventbase-workflow.js:1931-1933`).

**Le finalize partagé.** Il n'agit que si le slot EventBase est encore celui posé et que l'UUID du chat n'a pas changé ; il réserve `loreBytes`, les octets du préfixe et du suffixe XML, et les quatre autres blocs, puis reformate les événements avec le reste ; il met à jour le slot, la trace, le callback `onSelected`, et affiche le toast (`src/features/eventbase/eventbase-workflow.js:1925-1941`). Le rapport `recordMemoryBlocks` ne réunit les octets réels qu'après ce finalize (`src/index.js:610`). Le budget porte sur le **corps** du bloc ; le rapport inclut le framing, le RAG et le XML et peut donc montrer un total supérieur au cap (`README.md:642`). Les estimations reposent sur 3 octets par token, une approximation (`src/shared/scene-budget-core.js:1-5`). [NV] : aucune mesure réelle TauriTavern/Qdrant n'a validé ces bornes (`README.md:642`).

---

## 6.8 Formatage du bloc, sécurité du texte et injection

**Emplacements.** Cinq tags distincts : `EVENTBASE_PROMPT_TAG`, `SUMMARIZER_PROMPT_TAG`, `CORE_FACTS_PROMPT_TAG`, `STORY_STATE_PROMPT_TAG`, `EXACT_QUOTES_PROMPT_TAG` (`src/shared/constants.js:17-32`). `placePromptBlock` les place tous au même `position` / `depth` ; `injection_role` n'est utilisé qu'en `IN_CHAT`, sinon le rôle est forcé à `SYSTEM` (`src/shared/prompt-block-placement.js:14-20`). Valeurs par défaut : position `IN_CHAT`, profondeur 2, rôle `SYSTEM` (`src/index.js:199-204`). L'ordre relatif de deux blocs placés à la même profondeur dépend de SillyTavern, pas de ce code ; il n'est pas vérifié ici. [NV]

**Bloc EventBase.** Texte non vide = `MEMORY_FRAMING` + éventuelle balise XML (`rag_xml_tag`, `VectFoxMemory` par défaut) + `rag_context` substitué + corps + fermeture (`src/features/eventbase/eventbase-workflow.js:1906-1913` ; `src/index.js:280-281` ; le framing est dans `src/features/eventbase/eventbase-memory-block.js:10-13`). Sans événement, le bloc est vidé (`:1847-1861`). Quatre formats : `densetext` (défaut), `jsonarray`, `compactjson`, `summaryonly` (`src/index.js:392` ; `src/shared/eventbase-injection-core.js:711-738`). Les champs injectés sont une liste blanche (type, importance, ordre de message, résumé, date, lieu, cause, résultat, personnages, lieux, objets, concepts, mots-clés, fils, indices, persistance, marques) (`:197-232`). Avant le formatage, les événements sont réordonnés **chronologiquement** par `source_window_end` (ou par cadre de conversation, avec `real_world_date`) ; le rang de pertinence `context_relevance_rank` est figé dans l'ordre du classement avant ce tri (`:488-522,716-719`). L'en-tête rappelle l'ordre chronologique et distingue pertinence et importance, et ajoute les notes `time_ago`, `changed_since`, `not_present`, `updates` seulement si nécessaire (`:403-432,711-738`). Le format dense émet `state_hints`, `thread_status` ou `open_threads`, `should_persist` ; le format résumé n'émet qu'un résumé et les hints ; JSON garde les champs structurés (`:319-337,389-397,254-259`).

**Sécurité du texte non fiable.** Les événements stockés peuvent venir d'une collection importée : tout texte est nettoyé contre les macros de l'hôte (espaces insérés entre accolades), les balises d'enveloppe protégées (`VectFoxMemory`, `VectFoxSummarizer`, `memory`, plus `rag_xml_tag` configuré) sont échappées, les retours de ligne sont repliés pour empêcher la falsification de lignes `# Event`, `summary:` ou `- #N:` ; les valeurs JSON sont assainies récursivement (`src/shared/eventbase-injection-core.js:9-15,31-148`). Les textes fournis par l'utilisateur (`rag_context`) et le framing constant ne passent pas par ce nettoyage (`:14-15` ; `src/features/eventbase/eventbase-workflow.js:1906-1913`). [C]

**StoryArc et Core Facts.** `formatStoryArcForInjection` écrit une ligne par événement : position dans la conversation, cause, résumé, résultat, lieu/date, puis notes d'audience, d'état, de fil, de mise à jour ; le header dépend de la forme (`scene`, `chain`, `why`, `current`, etc.) ; sous `maxBytes`, seules des lignes entières sont gardées, avec header et première ligne protégés (`src/shared/eventbase-injection-core.js:528-691`). `formatCoreFactsBlock` utilise les mêmes formateurs mais un header « always true » et laisse `context_relevance_rank` vide ; la sélection initiale est triée par importance puis récence, le bloc rendu est ensuite chronologique (`:745-787` ; `src/features/collections/eventbase-pins.js:111-118`).

**Autres blocs.** Le bloc Summarizer est un encadré `<VectFoxSummarizer>` avec une ligne `(recorded at msg N) ...`, éventuellement des détails indentés et les mentions d'audience/belief (`src/features/eventbase/summarizer-injection.js:543-596,606-630`). Le bloc Core Facts est placé par `placePromptBlock` après lecture des épingles (`src/features/eventbase/eventbase-reply.js:137-150`). Le bloc Story State est `<VectTauriStoryState>` (`src/features/vecttauri/story-state.js:173-178`). Le bloc Exact Quotes est un header suivi de lignes `- msg N, speaker: “…”` (`src/features/eventbase/exact-quotes-core.js:392-413`). Les blocs sont vidés au début de chaque génération (`src/features/eventbase/eventbase-reply.js:118-124`).

**Compression lore optionnelle.** Si `eventbase_compress_lore` est actif, `GENERATE_AFTER_DATA` appelle `compressPendingLore` sur les messages système pour remplacer un résumé identique à une entrée LoreBase par une référence ; cela ne concerne pas le bloc Stocké mais le prompt assemblé (`src/index.js:1015-1017` ; `src/shared/context-report.js:232-240`). Hors périmètre détaillé ici.

---

## 6.9 Agent Mode

**Rôle.** Unique appel LLM de planification qui écrit des recherches complémentaires, exécutées en parallèle de la pré-recherche ; les résultats ajoutent au plus **5 sièges** sans retirer les sièges de la pré-recherche (`src/features/eventbase/agentic-retrieval.js:1-25,219-270` ; `src/features/eventbase/planner-seats-core.js:12,29-51` ; `README.md:838`). Le planificateur ne reçoit pas les résultats de la pré-recherche : les deux démarrent ensemble (`src/features/eventbase/agentic-retrieval.js:222` ; test `tests/agent-mode-planner.test.js:307-317`).

**Déclencheur.** `agentic_retrieval_enabled === true`, pas d'isolation de branche, pas de mode StoryArc, et **backend global Qdrant** (`src/index.js:493` ; `src/features/eventbase/agentic-retrieval.js:99-111`). Sans Qdrant, un avertissement collant nomme le réglage et la pré-recherche continue (`agentic-retrieval.js:63,107-110`). Sans collection vivante à interroger, le planificateur n'est pas appelé, pour ne pas payer un appel perdu (`:320-325`).

**Entrées du planificateur.** `agentic_retrieval_chat_depth` derniers messages non système, lus via `chatMessages()` (le chat vivant, pas le tableau `chat` reçu par l'intercepteur), avec blocs de raisonnement et blocs de jeu retirés, 3 500 caractères par tour (`src/features/eventbase/agentic-retrieval.js:27,967-987` ; `src/index.js:512`). Le message courant et le contexte récent sont assemblés par `buildPlannerUserMessage` (`agentic-retrieval.js:342-345`). La langue de sortie suit le mode de langue de l'histoire (`:347`).

**Appel et validation.** Le planificateur est un appel JSON (deux messages système/utilisateur) avec température 0,2, `maxTokens = resolveAgenticMaxTokens` et son propre timeout ; le provider peut hériter du modèle EventBase (`src/features/eventbase/agentic-retrieval.js:359-405,890-915` ; `src/shared/retrieval-budget.js:135-142` ; `src/index.js:504-522`). Son exécution attend son tour dans la file de connexion, hors de l'étape, avec priorité `isUrgent` (`agentic-retrieval.js:366-390`). La réponse est débarrassée des blocs de raisonnement, des fences Markdown, puis parsée ; à défaut, le premier objet/tableau JSON équilibré est extrait (`:936-955`). Si `queries` n'est pas un tableau, c'est un échec (`:426-429`). Sinon, chaque requête est une chaîne de 3 à 300 caractères, dédupliquée par casse, plafonnée à 1–6 (`:430-431,1006-1021`). Celles déjà cherchées par la pré-recherche (textes et pièces) sont retirées (`:435-444,1030-1037`). Un tableau vide est un « rien à chercher » valide, pas un échec (`:425-429` ; test `tests/agent-mode-planner.test.js:443-447`).

**Fan-out.** Chaque requête planifiée est embarquée une fois, puis recherche chaque collection vivante (`searchEventCollection`) ; la limite « Search timeout » couvre l'embedding et les recherches d'une requête, pas chaque appel séparément (`agentic-retrieval.js:446-531`). Les requêtes et les collections sont lancées en parallèle (`:467-507`). Une requête en échec ou trop lente perd ses hits, les autres restent ; si **toutes** échouent, le tour signale un échec (`:509-512`). Chaque hit est tagué `_sortFrame` pour le regroupement de l'injecteur (`:497-503`).

**Sélection des sièges.** `seatPlannerHits` prend les listes dans l'ordre des requêtes, ignore ce que la pré-recherche a déjà trouvé/assis, applique importance, dédup de contexte, dédup Core Facts et dédup quasi-doublon, puis s'arrête à 5 (`src/features/eventbase/agentic-retrieval.js:230-245` ; `src/features/eventbase/planner-seats-core.js:29-51`). Aucun second re-rank n'est fait (test `tests/agent-mode-planner.test.js:165-171`).

**Paramètres et budgets.** `agentic_retrieval_max_queries` (défaut 6), `agentic_retrieval_chat_depth` (3), `agentic_retrieval_timeout_ms` (30 s, borné 1–60 s), `agentic_retrieval_query_timeout_ms` (10 s, borné 1–60 s), `agentic_retrieval_max_tokens` (2 000, 256–32 000) (`src/index.js:512-522` ; `src/shared/constants.js:79-106` ; `src/shared/retrieval-budget.js:97-142`). La limite externe EventBase additionne planificateur + recherche Agent Mode, ou 3 × planificateur + recherche sous StoryArc (`src/shared/retrieval-budget.js:183-188`).

**Échecs et repli.** Toute panne du planificateur, sortie invalide, liste absente ou échec de fan-out laisse la pré-recherche intacte ; l'échec est ajouté au compteur de recherches en échec du tour, avec priorité au premier message (`src/features/eventbase/agentic-retrieval.js:279-289,397-405,510-512`). Un problème de configuration (profil supprimé, modèle invalide) déclenche l'avertissement collant (`:310-315` ; `src/shared/model-config-notifier.js`). Le mode est visible dans la trace et les logs (`agenticMode`, requêtes, rationale, timings, `agentic-retrieval.js:254-269`). [C]

---

## 6.10 Points d'insertion de StoryArc et de LoreBase

**StoryArc.** `retrieveEventsForTurn` décide dans cet ordre : isolation de branche → `retrieveEvents` simple ; `story_arc_mode_enabled` → `_retrieveWithStoryArc` ; Agent Mode off → `retrieveEvents` ; Agent Mode on mais pas Qdrant → avertissement et `retrieveEvents` ; sinon planificateur (`src/features/eventbase/agentic-retrieval.js:97-112`). En mode StoryArc, le routeur et les lectures de recette sont lancés **en même temps** que la pré-recherche ; si le bloc est retenu, il remplace les événements de la pré-recherche ; si le routeur échoue ou ne donne pas de forme connue, la pré-recherche reste et l'échec est compté (`:124-178,619-648`). Aucun planificateur Agent Mode n'y tourne (`:101-106`). Le détail du routage, des recettes, des liens et du découpage appartient à la section StoryArc. À l'injection, l'option **Compress older StoryArc events** peut retirer les détails de lieu/date après 100 messages et la cause après 500, sous conditions (`README.md:579` ; voir section 8.7).

**LoreBase.** `prepareLoreBesideRetrieval` lance le pick LoreBase, vide la sélection retenue du scan précédent, exécute la récupération EventBase, attend le pick, exécute le callback `beforeHold` (les Exact Quotes, qui reçoivent alors le texte de lore), retient les picks pour le scan World Info et renvoie les octets de lore ; si l'utilisateur arrête, rien n'est retenu (`src/features/lorebase/lorebase-reply.js:748-768`). Les octets de lore reçus par `prepareReplyMemory` entrent dans le finalize et le rapport (`src/index.js:605-610` ; `src/features/eventbase/eventbase-workflow.js:1931-1934`). Le budget de lore est plafonné par la part `lore` (`src/features/lorebase/lorebase-reply.js:369-370`). Le fonctionnement interne du pick n'est pas audité ici.

---

## 6.11 Summarizer Injection

| Aspect | Constat |
|---|---|
| **Rôle** | Injecter les N événements les plus récents, indépendamment de leur similarité ; ce n'est pas un résumé LLM. [C] |
| **Déclencheur** | `summarizer_injection_enabled` et pas d'isolation de branche, à chaque réponse, dans le run parallèle E13 (`src/features/eventbase/eventbase-reply.js:266-272` ; `src/features/eventbase/summarizer-injection.js:54-67`). |
| **Entrées** | Collection en usage non en pause ; événements `metadata.eventbase === true` ; `summarizer_injection_count` (défaut 15, borné 1–50), `summarizer_injection_full_detail` (défaut true), `summarizer_injection_max_chars` (défaut 10 000, 0 = off), part `recap` du budget de scène (`src/index.js:360-371` ; `src/features/eventbase/summarizer-injection.js:458-512`). |
| **Traitement** | Lecture des fenêtres les plus récentes autour du tip, élargissement par doublement (minimum 500 messages ou `count × 20`), puis repli sur la lecture paginée de la collection (max 50 000 points par page) ; filtre, tri par `source_window_end` décroissant, coupe à N, rendu du plus ancien au plus récent (`summarizer-injection.js:349-440,505,594`). Le budget de caractères/octets est appliqué du plus récent au plus ancien ; le plus récent est protégé (`:558-596`). |
| **Sorties** | `<VectFoxSummarizer>` placé dans `SUMMARIZER_PROMPT_TAG` ; `eventIds` renvoyés pour la déduplication du budget partagé (`:535-538`). |
| **Échecs** | Bloc vidé si off, pas de chat, pas de collection, collection en pause, aucune donnée, ou listing en échec ; l'échec du listing termine le run de lecture (le reply continue sans récap) ; un run terminé ne publie rien (`:54-67,170-196,394-503` ; `tests/summarizer-injection.test.js`). |

---

## 6.12 Ghosting et sécurité World Info

**Rôle.** Retirer de la **copie de prompt** les messages anciens qu'EventBase a déjà lus, sans modifier le chat stocké ni l'interface ; l'effet est recalculé à chaque tour (`src/features/eventbase/summarizer-injection.js:213-258,260-347`).

**Déclencheur et prérequis.** Ghosting ET Summarizer Injection activés ; désactivé en isolation de branche (`:148-167`). L'auto-sync avant réponse (E10) est requis pour que le dernier tour soit lu avant le prompt ; il est attendu au E12 pour un maximum du Retrieval timeout (`src/features/eventbase/eventbase-reply.js:230,248-250` ; `README.md:716`).

**Calcul du retrait.** Le tour lit l'état de lecture par message (empreintes des mots, pas du balisage ; un message réécrit après lecture redevient non lu) et l'état des fenêtres de la collection ; il calcule le dernier message du prompt qui copie un message lu, puis `cutoff = min(inMemoryInPrompt, chat.length − keepFloor)`, aligné vers le bas sur la taille de lot (`eventbase_ghost_batch_size`) pour stabiliser le début du prompt (`summarizer-injection.js:132-146,213-347`). `keepFloor = max(keepRecent, 1, worldInfoScanFloor())` : le tour courant n'est jamais retiré, même avec `keepRecent = 0` (`:291-297`). Avant le cutoff, seuls les messages lus copiant un message du chat sont retirés ; restent un résumé d'une extension source, un message non lu (édité après lecture) et un message de prompt qui ne copie aucun message du chat (`:307-332`). Le tout est fait par `chat.splice(0, cutoff, ...staying)` sur la copie de l'intercepteur (`:332`). Le résultat est publié dans `window.VectFox_LastGhost` (`:338-346`).

**Sécurité des déclencheurs World Info.** `worldInfoScanFloor` prend le maximum de `world_info_depth`, du plus grand `scanDepth` d'entrée actif (cache rafraîchi sur `CHAT_CHANGED`, `WORLDINFO_UPDATED`, `WORLDINFO_SETTINGS_UPDATED`), et de `min_activations_depth_max` si `min_activations` est actif ; si le cap de `min_activations` vaut 0 (scan possible de tout le chat), le plancher est `Infinity`, donc none retiré (`summarizer-injection.js:69-130` ; `src/index.js:1019-1030`). C'est une protection par excès : elle peut réduire l'économie de tokens, jamais casser un scan WI par mots-clés. [C]

**Échecs et limites.** Un listing de fenêtres qui échoue laisse le tour répondre avec le registre seul ; un run terminé ne publie rien (`eventbase-reply.js:252-263` ; `summarizer-injection.js:180-196`). Si au moins 10 anciens messages non lus restent dans le prompt, un avertissement jaune unique par collection est affiché (`ghosting-unread-warning.js:11,32-51`). La pause de la collection ou l'absence de collection bloque le retrait (`summarizer-injection.js:164-167,207-211`). La mesure de coût « ~120 ms pour 2 600 messages » n'a pas été reproduite. [NV]

---

## 6.13 Exact Quotes

| Aspect | Constat |
|---|---|
| **Rôle** | Citer, mot pour mot, au plus deux anciens messages contenant une expression du dernier message du joueur qu'aucun autre bloc du prompt ne contient (une expression = deux mots « porteurs » proches, un nom rare, ou la chose désignée par la question). Complète l'extraction, qui peut avoir perdu un détail. [C] |
| **Déclencheur** | Réponse avec `queryText` non vide et `eventbase_exact_quotes === true` ; la closure est enregistrée en E15 et exécutée en E16, après recherche et LoreBase, avant le finalize (`src/features/eventbase/eventbase-reply.js:292-300` ; `src/index.js:605-607`). |
| **Défauts** | 2 citations maximum, 400 caractères par citation, jusqu'à 30 expressions comparées, 300 messages lus, `eventbase_quote_similarity = 0,8` (`src/features/eventbase/exact-quotes-core.js:20-39` ; `src/index.js:401-402`). |
| **Traitement IA** | Aucun LLM. Première passe purement lexicale ; si les mots exacts sont introuvables et que la similarité > 0 et que le fournisseur peut embarquer des requêtes, une **seule requête d'embeddings** compare l'expression à des expressions candidates, avec la limite `min(5 000 ms, Retrieval timeout)` (`src/features/eventbase/exact-quotes.js:84-100,40-58` ; `tests/exact-quotes.test.js:177`). Aucun appel si un bloc mémoire, un message visible ou LoreBase contient déjà les mots (`exact-quotes.js:89-99`). |
| **Sortie** | Bloc `EXACT_QUOTES_PROMPT_TAG` : header puis `- msg N, speaker (...): “citation”`, avec éventuel secret d'audience et expression demandée (`exact-quotes-core.js:392-413`). |
| **Échec** | Temps dépassé, erreur d'embedding ou arrêt utilisateur : la réponse part sans citation, avec au plus un avertissement de journal ; aucun toast (`exact-quotes.js:50-57,292-299`). Le texte est nettoyé contre macros et balises d'enveloppe. |

---

## 6.14 Core Facts

- **Rôle.** Injecter les événements épinglés dans un bloc séparé, toujours, sans passer par le Top-K ni par le score sémantique (`src/features/vecttauri/eventbase-core-facts.js:1-16` ; `README.md:1135-1145`).
- **Déclencheur.** `eventbase_core_facts_max > 0` ; défaut d'installation **0** (`src/index.js:389`), mais le résolveur retombe sur **8** si la clé est absente et le borne à 0–30 (`src/features/collections/eventbase-pins.js:20-36` ; test `tests/eventbase-core-facts.test.js:108-116`). Exécuté en E13 avec Story State, en isolation de branche désactivé (`src/features/eventbase/eventbase-reply.js:273-281`). Une lecture de déduplication des épingles se fait aussi pendant la recherche E11 si le réglage est > 0 (`src/features/eventbase/eventbase-retrieval.js:1151-1180`).
- **Épingles.** Stockées par collection (`pinnedEventHashes`) ; un événement est auto-épinglé à l'écriture s'il est `should_persist` et d'importance ≥ 8 (`src/features/collections/eventbase-pins.js:24,92-103`). Jeu de secours : `selectCoreFacts` trie importance décroissante puis récence (`:111-118`).
- **Lecture.** Aucun embedding : `listChunks({ hashes, limit })` ; si la réponse semble avoir ignoré le filtre, `getChunk` par hash manquant ; les collections sans épingle sont ignorées ; une collection en échec est journalisée et sautée ; seule l'annulation remonte (`src/features/vecttauri/eventbase-core-facts.js:41-117`). Cache mémoire par collection, clé = signature des hashes, TTL 5 minutes, invalidé par les mutations (`src/shared/core-facts-cache.js:10-52`).
- **Sortie et budget.** Bloc `CORE_FACTS_PROMPT_TAG` formaté par `formatCoreFactsBlock` ; cap `pins` de scène appliqué en retirant la fin ; les IDs réellement envoyés sont retournés pour la dédup du budget partagé (`src/features/eventbase/eventbase-reply.js:148-166` ; `src/shared/eventbase-injection-core.js:766-787`).
- **Échec.** `run.step` avec `continueRun` et repli `null` : pas de bloc, la réponse continue, Story State déjà injecté reste ; une erreur de configuration n'empêche pas le reste (`src/features/eventbase/eventbase-reply.js:141-146` ; `eventbase-core-facts.js:106-109`).

---

## 6.15 Story State

**Rôle.** Note courte sur la situation présente (où/quand, personnages, relations, objets, objectifs, fils ouverts), injectée à chaque réponse, mise à jour par le modèle EventBase (`src/features/vecttauri/story-state.js:1-22`). Le prompt impose cinq sections fixes (`SITUATION`, `PLAYER CHARACTER`, `RELATIONSHIPS`, `ITEMS AND ABILITIES`, `GOALS AND OPEN THREADS`) dans la langue de l'histoire (`src/features/vecttauri/story-state-prompts.js:12-84`).

**Mise à jour automatique.** Le hook n'est appelé qu'à la fin d'un run d'**auto-sync** avec au moins une fenêtre traitée et le feature activé (`src/features/eventbase/eventbase-workflow.js:675-680`). Chaque run ajoute le nombre de fenêtres à `pendingWindows` ; la mise à jour n'a lieu que tous les `story_state_update_every` (défaut 3, borné 1–20) et si le verrou n'est pas actif et le backoff expiré ; un échec arme un backoff exponentiel 60 s → 15 min (`src/features/vecttauri/story-state.js:38-74,87-95,509-515,998-1035` ; `src/index.js:536-540`). L'ingestion manuelle complète (`onFullIngestionRun`) ne crée la note que si elle est **absente** ; elle ne remplace jamais une note existante (`src/features/eventbase/eventbase-workflow.js:1502-1506` ; `src/features/vecttauri/story-state.js:1040-1056`).

**Mise à jour incrémentale.** Le modèle reçoit l'ancienne note et les nouveaux messages (≤ 30 messages, 1 200 caractères par message, 14 000 au total), par morceaux avancés depuis le curseur, au plus 8 morceaux par run ; un grand écart s'arrête `partial` avec un brouillon non injecté (`story-state.js:54-68,578-589,824-845,671-824`). La réponse est nettoyée de son raisonnement, validée contre les sections fixes, coupée à `maxChars`, et une réponse vide, JSON ou sans header est rejetée ; une note qui rétrécit sous 30 % d'une précédente note de plus de 300 caractères est jugée suspecte (`:137-167,534-555`). Une édition concurrente, un verrou ou une suppression annulent la mise à jour avant l'étape suivante ; chaque brouillon est enregistré mais n'est jamais injecté (`:463-505`). La réussite enregistre la note, une seule version précédente, l'ancre et le curseur (`:671-824`). L'appel LLM utilise la route du modèle EventBase (profil/vLLM/Custom), `eventbase_temperature` (0,2) et `eventbase_timeout_ms` (60 s), avec l'étiquette `storystate` (`:429-453`).
**Reconstruction et retour arrière.** `rebuildStoryState` parcourt le chat dans le sens ancien → récent, en checkpointant chaque étape ; la note existante n'est remplacée que si toutes les étapes réussissent (`:843-960`). `undoStoryState` restaure la version précédente une seule fois si son ancre correspond (`:380-390`). Les ancres sont des empreintes de préfixe (LOCUTEUR + mots, version 2), tolérantes aux renommages de personnages et au balisage, ce qui détecte un swipe ou une suppression (`src/features/vecttauri/story-state-history.js:1-8,60-72,148-164`). `rewindStoryState` est appelée à chaque `MESSAGE_DELETED` (`src/index.js:989`) ; `checkHistory` est aussi exécuté avant chaque mise à jour et chaque injection : si l'ancre de la note ne correspond plus, la version précédente n'est restaurée que si **son** ancre correspond, sinon la note est vidée et l'ancienne conservée dans `excludedText` (`story-state.js:277-320` ; test `tests/story-state.test.js:963-1015`). Le verrou bloque les réécritures automatiques mais n'empêche pas l'exclusion d'une note incompatible (`story-state.js:87-95,277-308`). [C]
**Injection.** `runStoryStateInjection` est synchrone, appelée dans le run Core Facts/Story State (E13), indépendante de la collecte et sans appel LLM ; elle applique `story_state_max_chars` et la part `state` du budget de scène (wrapper compris, sans minimum garanti), place le bloc et se vide si la feature ou le master switch est off (`src/features/eventbase/eventbase-reply.js:137,273-281` ; `src/features/vecttauri/story-state.js:1073-1114`). Elle attrape toute erreur. [C]

---

## 6.16 Last retrieval et trace

- **Trace.** Pour chaque recherche, `retrieveEvents` construit une trace compacte en mémoire si `eventbase_inspector_enabled !== false` (actif par défaut), stockée par chat (10 chats maximum), candidats plafonnés à 60, résumés à 160 caractères, requête à 300 (`src/shared/retrieval-trace.js:25-66` ; `src/features/eventbase/eventbase-retrieval.js:1197-1228`). Statuts : `injected`, `below_top_k`, `below_min_importance`, `deduped`, `filtered_other`, `already_core_fact`, `ceded_to_variety`, `ceded_to_recall`, `trimmed_by_budget`, `replaced_by_story_arc` (`src/shared/retrieval-trace.js:34-50`). Les composantes par événement sont `cosine/importance/persist/recency/anchor`, `formula/anchor` ou `pair/age` selon le chemin (`src/features/eventbase/eventbase-retrieval.js:1212-1225` ; `src/features/vecttauri/retrieval-inspector.js:55-65`).
- **Provisoire puis finalisée.** La trace de recherche est d'abord provisoire ; un jeton est rendu dans `debug.traceToken`. `finalizeRetrievalTrace` ne superpose les événements réellement injectés, les octets du bloc complet, `sharedBudgetFinalized` et les éléments coupés par le budget que si le jeton désigne encore la trace courante ; un chat changé ou une trace plus récente n'est pas écrasé (`src/shared/retrieval-trace.js:206-257,284-334` ; `src/features/eventbase/eventbase-workflow.js:1766-1823`). Un aperçu s'affiche comme la trace courante du chat, mais il ne remplace pas la trace de réponse conservée pour le reçu mémoire (`src/shared/retrieval-trace.js:284-307`). Conséquence : avec le budget partagé par défaut, la trace d'une réponse ne devient définitive qu'au finalize E17, après le pick LoreBase et les Exact Quotes ; si le slot est remplacé ou le chat changé entre-temps, elle reste provisoire (`README.md:1159`).
- **Inspecteur.** Le bouton ChatHistory ouvre `openRetrievalInspector` (`src/features/settings-panel/settings-panel.js:2093-2096` ; `src/features/settings-panel/chathistory-page-markup.js:75`). L'écran montre la requête, le backend, le mode de re-rank, le résultat final (nombre, octets, budget, coupures), les composantes et les statuts ; il permet de filtrer les abandonnés et de comparer par similarité/importance/position (`src/features/vecttauri/retrieval-inspector.js:42-53,97-146`). Un « reçu mémoire » sous la dernière réponse ouvre la même trace de la réponse, pas celle d'une recherche test (`src/features/recap/memory-receipt.js:106-121`). La trace reste mémoire uniquement, jamais persistée (`src/shared/retrieval-trace.js:5-20`). [C]

---

## 6.17 Tableau récapitulatif

| Fonction | Déclencheur | Appels IA | Entrées principales | Sortie | Échec / repli | Sources clés |
|---|---|---|---|---|---|---|
| **Recherche EventBase** | Réponse, `should_search_eventbase_on_reply`, `queryText` non vide | Embedding de requête ; LLM seulement via Agent Mode ou routeur StoryArc | `keywordQuery`, `searchText`, collections verrouillées, réglages | Événements classés/filtrés/dédupliqués | Run terminé → aucun bloc ; échec embedding/collection propre → run terminé ; autres → comptés | `eventbase-reply.js:232-246` ; `eventbase-retrieval.js:867-1262` |
| **Re-rank JS** | Dans la recherche | Aucun | Candidats + métadonnées + ancre + paire | Score final, ordre | Poids cosinus forcé à 0 sans plugin ; aucun | `eventbase-retrieval.js:44-49,897-929,1082-1123` |
| **Agent Mode** | `agentic_retrieval_enabled`, Qdrant global, pas StoryArc | 1 appel planificateur + embeddings de requêtes | Derniers tours, message courant, collections vivantes | ≤ 5 sièges ajoutés | Repli pré-recherche dans tous les cas ; échec compté | `agentic-retrieval.js:97-112,306-531` ; `planner-seats-core.js:29-51` |
| **StoryArc (insertion)** | `story_arc_mode_enabled` | Routeur et recette (hors section) | Chat, message, collection du chat | Bloc chronologique ou pré-recherche | Routeur échoué/inconnu → pré-recherche | `agentic-retrieval.js:124-178` |
| **Summarizer** | Feature activée | Aucun | N derniers événements de la collection en usage | Bloc `<VectFoxSummarizer>` | Bloc vidé ; listing en échec → run terminé | `summarizer-injection.js:54-67,458-596` |
| **Ghosting** | Ghosting + Summarizer | Aucun | Statut de lecture, fenêtres, messages du prompt | Messages lus retirés de la copie de prompt | Listing en échec → registre seul ; WI plancher protège | `summarizer-injection.js:260-347` ; `eventbase-reply.js:256-290` |
| **Exact Quotes** | `queryText` + feature | 0 ou 1 requête d'embeddings par expression | Prompt (ghosté), dernier message, blocs connus, lore | Bloc de citations (≤ 2) | Erreur/timeout → aucune citation | `exact-quotes.js:84-120` ; `index.js:605-607` |
| **Core Facts** | `core_facts_max > 0` | Aucun (lecture par hash) | Épingles de la collection du chat | Bloc `CORE_FACTS_PROMPT_TAG` | Lecture en échec → pas de bloc ; réponse continue | `eventbase-core-facts.js:41-117` ; `eventbase-reply.js:134-167` |
| **Story State** | Feature activée | Mise à jour LLM après auto-sync ; injection sans LLM | Note du chat, messages, budget | Bloc `<VectTauriStoryState>` | Erreur → réponse continue ; note invalide exclue | `story-state.js:998-1114` |
| **Last retrieval** | Bouton / reçu mémoire | Aucun | Trace en mémoire du chat | Popup d'inspection | Pas de trace → message « none yet » | `retrieval-trace.js` ; `retrieval-inspector.js:97-146` |

---

## 6.18 Confrontation au README

| Affirmation du README | Ce que fait le code | Verdict |
|---|---|---|
| « Chaque recherche combine similarité, score BM25, filtres et re-rank pondéré similarité/importance/persistance/fraîcheur » (`README.md:121-126`) | Juste pour la chaîne ; la formule finale ne contient **pas** le score BM25 (`src/features/eventbase/eventbase-retrieval.js:1082-1111`). BM25 sélectionne/réordonne les candidats (A1) ou alimente le sparse/RRF (Qdrant) (`src/features/eventbase/eventbase-search.js:26-32` ; `src/features/vector-backend/qdrant.js:1168-1207`). | **[N]** |
| Qdrant : « RRF côté serveur, en un seul appel » (`README.md:134`) | `hybridQuery` fait l'hybride et une **lecture dense parallèle** pour obtenir le cosinus (`src/features/vector-backend/qdrant.js:1192-1207`) ; le re-rank natif avec seuil ajoute une recherche de similarité `topK × 4` (`src/features/eventbase/eventbase-retrieval.js:236-258`). Le RRF est bien côté serveur, mais les lectures ne se réduisent pas à un appel. | **[N]** |
| « Shared memory budget » et « Adaptive memory budget » facultatifs (`README.md:547,551-552`) | Vrais interrupteurs, mais `eventbase_context_profile: true` et `eventbase_scene_budget: true` par défaut (`src/index.js:396-398`) imposent `allocate: true` (`src/shared/scene-budget-core.js:40-55`) et `withSceneBudget` force le budget partagé (`src/features/eventbase/scene-budget.js:71-78`). L'effet du finalize est donc actif par défaut. | **[N]** (effet pratique) |
| « Query Tester : affiche ce qu'EventBase injecterait. Rien n'est envoyé. » (`README.md:325`) | L'aperçu exécute la vraie recherche en dry-run, mais **sans** profil mémoire, budget de scène, boost de paire ni finalize (`src/features/diagnostics/query-tester.js:27-33` ; `src/features/eventbase/eventbase-reply.js:78-92`) ; il envoie des embeddings de requête et peut appeler le planificateur Agent Mode ou le routeur StoryArc (`src/features/eventbase/eventbase-reply.js:62-70`). « Rien n'est envoyé » est trompeur s'il s'agit d'appels réseau. | **[É]** pour le coût et la fidélité |
| « Story State ... mise à jour après les runs EventBase » (`README.md:1103`) | Mise à jour automatique seulement en fin de run d'**auto-sync** (fenêtres > 0) (`src/features/eventbase/eventbase-workflow.js:675-680`) ; l'ingestion manuelle complète ne crée la note que si elle est absente (`src/features/vecttauri/story-state.js:1040-1056`). | **[N]** |
| « Tous les blocs VectTauri (mémoire, Summarizer, Core Facts, Story State) vont à cet endroit » (`README.md:452`) | Exact Quotes utilise aussi `placePromptBlock` avec la même position/profondeur (`src/shared/prompt-block-placement.js:14-20` ; `src/features/eventbase/exact-quotes.js:118`) ; il est omis de la liste. | **[N]** |
| « Re-rank in Qdrant ... Off par défaut » (`README.md:444`) ; poids 0,55/0,20/0,15/0,10 (`README.md:650`) | Conforme au code par défaut (`src/index.js:483` ; `src/features/eventbase/eventbase-retrieval.js:881-886`) ; le re-rank natif est opt-in et la formule JS reste le chemin par défaut. | **[C]** |
| « Core Facts lus par identifiants, sans parcourir la collection » (`README.md:1145`) | `listChunks({ hashes })`, avec repli `getChunk` si le transport ignore le filtre (`src/features/vecttauri/eventbase-core-facts.js:67-101`). | **[C]**, nuance de repli |
| « Agent Mode ... écrit 1 à 6 recherches ... ajoute jusqu'à 5 événements » (`README.md:838`) | 1–6 en borne haute ; un tableau vide est valide et ne produit aucune recherche (`src/features/eventbase/agentic-retrieval.js:425-431,1006-1021`). 5 sièges exacts (`src/features/eventbase/planner-seats-core.js:12`). | **[C]**, nuance 0 possible |
| « Extraction consciente de la mémoire ... Aucun appel modèle en plus : une lecture de la base et quelques centaines de tokens par fenêtre » (`README.md:562`) | Hors périmètre détaillé ici (section extraction), mais la lecture « similaire » appelle `searchEventCollection` sans vecteur (`src/features/eventbase/eventbase-memory-neighbors.js:46-53`), donc déclenche des embeddings de requête pour chaque pièce (`src/features/eventbase/eventbase-search.js:97-102` ; `src/features/vector-backend/vector-api.js:904-914`). La lecture de la base n'est donc pas le seul coût. La section 5 (§5.7.1) conclut à un **Écart** sur le coût payant et à un **Confirmé** pour le nombre d'appels LLM d'extraction. | **[N]/[É]** — verdict aligné sur 5.7.1 |
| « Événements épinglés ... lecture bornée par Retrieval timeout » (`README.md:1145`) | L'étape Core Facts est dans un `runWithinTimeLimit` de base (`src/features/eventbase/eventbase-reply.js:273-281`), et la lecture de dédup dans E11 est une étape du run EventBase (`src/features/eventbase/eventbase-retrieval.js:1164-1171`) ; conforme. | **[C]** |
| « L'inspecteur est actif tant que `eventbase_inspector_enabled` n'est pas `false` » (`README.md:1159`) | `isInspectorEnabled` teste exactement `!== false` (`src/shared/retrieval-trace.js:63-66`) ; trace provisoire puis finalisée, avec les limites décrites. | **[C]** |
| `events per reply` 10 (`README.md:530`) | Défaut d'installation 10 (`src/index.js:387`), mais le repli de code si la clé est absente est **8** (`src/features/eventbase/eventbase-retrieval.js:868,1181`). | **[N]** (repli) |

---

## 6.19 Limites, risques et zones non vérifiées

1. **Aucune validation réelle des budgets** : les essais TauriTavern/Qdrant ne sont pas rejoués ; l'estimation 3 octets/token et les bornes de scène/profil restent heuristiques (`README.md:642` ; `src/shared/scene-budget-core.js:1-5`). [NV]
2. **Le finalize partagé par défaut** modifie le bloc après coup ; la trace peut rester provisoire si le slot est remplacé ou le chat changé, et le coût de LoreBase/Exact Quotes s'ajoute au temps de préparation (`src/features/eventbase/eventbase-workflow.js:1925-1941` ; `src/features/eventbase/eventbase-reply.js:292-300`). [C]
3. **Les aperçus ne sont pas le chemin de réponse** : Query Tester, `/vf-search` et Recall Lab n'appliquent ni profils mémoire ni budget de scène/profil ; un utilisateur qui règle son rappel sur un profil peut voir un bloc différent en réel (`src/features/diagnostics/query-tester.js:27-33` ; `src/features/eventbase/eventbase-reply.js:78-92`). [C]
4. **Les réglages de profil et de scène sont appliqués à la réponse, pas à l'aperçu**, et `eventbase_scene_budget`/`context_profile` sont true par défaut ; l'effet combiné est peu lisible dans l'interface (interrupteurs « partagé » et « adaptatif » affichés off alors que le finalize tourne). [C]
5. **Le budget de scène dépend du rapport de la réponse précédente** : au premier tour, ou si le rapport a été effacé par un changement de chat, le calcul retombe sur 15 % de la fenêtre (`src/features/eventbase/scene-budget.js:43-62` ; `src/index.js:986-987`). [C]
6. **Le mode Agent et le re-rank natif testent le backend global**, pas le backend de la collection verrouillée ; un chat qui verrouille une collection Qdrant alors que le backend actif est Standard n'en bénéficie pas (`src/features/eventbase/agentic-retrieval.js:107` ; `src/features/eventbase/eventbase-retrieval.js:881-885`). [C]
7. **Le planificateur lit `chatMessages()`**, pas le tableau `chat` remis à l'intercepteur ; sur un swipe/regenerate, la source exacte lue mérite une vérification sur hôte réel (`src/features/eventbase/agentic-retrieval.js:27,973-987`). [N]
8. **Les événements ajoutés par Agent Mode ne passent pas par le re-rank** : ils sont filtrés et dédupliqués, puis ajoutés jusqu'à 5, ce qui peut dépasser le top-K nominal et être élagués par le budget (`agentic-retrieval.js:230-269` ; `planner-seats-core.js:12`). [C]
9. **Le Ghosting dépend d'une lecture préalable de l'auto-sync** ; sans elle, le tour courant reste non lu et n'est pas retiré ; un listing de fenêtres qui échoue réduit le retrait (`src/features/eventbase/summarizer-injection.js:180-211` ; `src/features/eventbase/eventbase-reply.js:230,248-250`). [C]
10. **Coût de la mémoire consciente** : la lecture « similaire » lors de l'extraction utilise `searchEventCollection`, donc des embeddings de requête, contrairement à la lecture « récente » qui lit par fenêtre (`src/features/eventbase/eventbase-memory-neighbors.js:46-53` ; `README.md:562`). Confirmé par la section 5 : lectures de plage, au moins un embedding par fenêtre, bloc non plafonné ; coût chiffré non mesuré. [C] pour le code, [NV] pour le coût chiffré.
11. **Messages d'échec et observabilité** : le run de base agrège plusieurs causes (embedding, liste, modèle) dans un message destiné à l'utilisateur ; les traces en mémoire ne sont pas persistées et sont limitées à 10 chats/60 candidats (`src/shared/timed-run.js:359-383` ; `src/shared/retrieval-trace.js:25-32,263-307`). [C]
12. **Preview memory** : la fenêtre arrive après les appels de recherche/lore et ne gèle pas le scan World Info ; ce qui est affiché n'est donc pas garanti identique au prompt final (`src/shared/memory-preview.js:1-21`), et les coûts sont déjà engagés. [C]
13. **Pas de test de charge réel** : les temps d'attente, les appels concurrents d'Agent Mode et les pics de ghosting n'ont pas été mesurés sur un vrai serveur Qdrant ou un fournisseur réel. [NV]

---

## 6.20 Références

- **Entrée et orchestration** : `manifest.json:6` ; `src/index.js:578-616,986-1030` ; `src/shared/reply-stop.js:15-24` ; `src/shared/last-generation-core.js:30-42` ; `src/shared/prompt-block-placement.js:14-20` ; `src/shared/timed-run.js:33-61,359-383,475-491` ; `src/shared/retrieval-budget.js` ; `src/shared/constants.js:17-32,60-106` ; `src/shared/memory-profiles.js`.
- **EventBase** : `src/features/eventbase/eventbase-reply.js` ; `eventbase-workflow.js` ; `eventbase-retrieval.js` ; `eventbase-search.js` ; `eventbase-memory-block.js` ; `eventbase-injection.js` ; `agentic-retrieval.js` ; `planner-seats-core.js` ; `eventbase-search-reuse.js` ; `eventbase-scene-recall.js` ; `event-variety-core.js` ; `memory-tiers.js` ; `eventbase-updates-core.js` ; `eventbase-memory-neighbors.js`.
- **VectTauri** : `src/features/vecttauri/eventbase-core-facts.js` ; `story-state.js` ; `story-state-history.js` ; `story-state-prompts.js` ; `retrieval-inspector.js` ; `src/shared/retrieval-trace.js` ; `src/shared/context-report.js`.
- **Recherche/infrastructure** (point d'insertion seulement) : `src/features/vector-backend/vector-api.js:843-846,889-1038` ; `hybrid-search.js` ; `qdrant.js:1055-1057,1160-1453` ; `src/features/eventbase/eventbase-search.js:97-133`.
- **Budgets** : `src/features/eventbase/scene-budget.js` ; `src/shared/scene-budget-core.js` ; `src/features/eventbase/eventbase-memory-block.js:26-52,234-322`.
- **LoreBase / StoryArc / Extraction** : `src/features/lorebase/lorebase-reply.js:369-370,748-768` ; `src/features/eventbase/eventbase-memory-neighbors.js:1-53` (coût d'embedding signalé) ; sections dédiées du rapport.
- **Tests ciblés exécutés** : `tests/eventbase-retrieval.test.js` ; `eventbase-retrieval-dedup.test.js` ; `eventbase-reply-parallel-bounds.test.js` ; `eventbase-reply-reads.test.js` ; `reply-stop.test.js` ; `retrieval-past-its-time-limit.test.js` ; `eventbase-injection-order.test.js` ; `eventbase-memory-block.test.js` ; `shared-budget-finalize.test.js` ; `eventbase-search-reuse.test.js` ; `retrieval-budget.test.js` ; `retrieval-trace.test.js` ; `retrieval-inspector.test.js` ; `scene-budget.test.js` ; `scene-budget-core.test.js` ; `agent-mode-planner.test.js` ; `agent-mode-planner-prompts.test.js` ; `planner-seats-core.test.js` ; `summarizer-injection.test.js` ; `summarizer-recent-window.test.js` ; `story-state.test.js` ; `eventbase-core-facts.test.js` ; `exact-quotes.test.js` ; `exact-quotes-core.test.js` ; `event-variety-core.test.js` ; `eventbase-updates-recall.test.js`.
- **Commande de vérification** : `npx vitest run <fichiers ci-dessus>` ; 26 fichiers, **759 tests réussis**, 0 échec.

---

## 6.21 Résumé factuel (5–10 lignes)

- Le chemin de réponse est câblé par `manifest.json:6` et `src/index.js:578-613` ; il vide toujours les cinq blocs, applique profil et budget de scène, lance LoreBase en parallèle, exécute la recherche sous limite de temps, puis trois lectures parallèles, le ghosting, les Exact Quotes et le finalize.
- Le re-rank par défaut est une **formule déterministe** (`cosinus 0,55 + importance 0,20 + persistance 0,15 + fraîcheur 0,10`, plus ancre/paire/décote), sans cross-encoder ni LLM (`src/features/eventbase/eventbase-retrieval.js:44-49,1082-1123`).
- Les mécanismes non-LLM sont nombreux et ordonnés : tiers et décote d'âge au scoring ; variété et recall de fil/date au choix des sièges ; Jaccard/cosinus avant les sièges ; consolidation, hints d'état/de présence, liens `updates` et marques au formatage (`src/features/eventbase/eventbase-retrieval.js:1114-1193` ; `src/features/eventbase/eventbase-memory-block.js:65-235`).
- Agent Mode ajoute 1 appel LLM de planification et un fan-out, avec 5 sièges maximum et repli systématique sur la pré-recherche ; StoryArc et LoreBase s'insèrent dans cette orchestration sans en changer le point d'entrée (`src/features/eventbase/agentic-retrieval.js:97-112,219-531`).
- **Risque/écart principal** : le profil de contexte et le budget de scène étant actifs par défaut, le finalize partagé et ses coupes s'appliquent même avec les interrupteurs « partagé »/« adaptatif » off ; les aperçus ne les rejouent pas (`src/index.js:396-398` ; `src/features/eventbase/scene-budget.js:71-78` ; `src/features/diagnostics/query-tester.js:27-33`).
- **Écart README confirmé** : Query Tester n'est pas le bloc final (pas de profil/scène/finalize) et n'est pas sans envoi réseau (embeddings, planificateur/routeur possibles) (`README.md:325` ; `src/features/eventbase/eventbase-reply.js:62-70,78-92`).
- **Écart README confirmé (section 5 §5.7.1)** : la mémoire consciente d'extraction déclenche des embeddings via `searchEventCollection`, ce que le README résume par « aucun appel modèle en plus » (`README.md:562` ; `src/features/eventbase/eventbase-memory-neighbors.js:46-53`).
- **Preuves** : 26 fichiers de tests ciblés, 759 tests réussis ; aucune mesure réelle ni test de charge n'a été exécuté dans cet audit.


---

<a id="ch-7"></a>

# 7. Embeddings, backends vectoriels, moteur de recherche et appels LLM

> Audit IA de VectTauri, commit `301c129e`. Périmètre : `src/features/{embedding,vector-backend,keyword-search,llm-provider}/`, `src/index.js`, tests et docs techniques associés.
> **Statut des preuves** : ✅ confirmé par le code (et le test indiqué) · ◐ inféré du code/commentaires, non exécuté contre un serveur réel · ○ non vérifié dans ce dépôt (service externe) · renvois `:L-L` sans chemin = citation précédente. **Tests exécutés** : 10 fichiers, **431 tests passés** (détail en 7.9).

## 7.1 Concepts et schéma mental

| Concept | Définition | Ce que le code fait réellement |
|---|---|---|
| **Embedding** | Vecteur de réels représentant le sens d'un texte ; sa longueur est la *dimension*. | Aucune dimension imposée : mesurée sur le premier vecteur (`src/features/vector-backend/builtin-qdrant.js:855-867`), mémorisée par modèle pour la clé de cache (`src/features/vector-backend/embedding-cache.js:102-105`). |
| **Similarité cosinus** | Angle entre deux vecteurs : 1 = identiques, 0 = orthogonaux ; indépendante de la norme. | Calcul direct dans le shim (`src/features/vector-backend/builtin-similharity.js:616-629`) et outil partagé (`src/shared/vector-math.js:8-22`) ; Qdrant est créé avec `distance: 'Cosine'` (`src/features/vector-backend/builtin-qdrant.js:555`). Métrique interne de Vectra : hors dépôt ○. |
| **Produit scalaire / normalisation** | Le cosinus est le produit scalaire de vecteurs normalisés. | Les vecteurs ne sont pas normalisés avant envoi ; c'est la distance `Cosine` de Qdrant ou le cosinus client qui normalise ◐. |
| **ANN / index** | Recherche approchée des plus proches voisins. | **Aucune configuration HNSW dans le dépôt** (recherche vaine dans `src/`, `index.js`, `tests/`, `Doc/technical/`) ✅ ; Qdrant applique donc ses réglages par défaut ◐. Côté client, seuls des plafonds de candidats : A1 `min(100, max(10, 2×topK))` (`src/features/keyword-search/bm25-scorer.js:877-879`), A2 `min(3×topK, 100)` (`src/features/vector-backend/hybrid-search.js:129`), A3 `4×topK` par bras (`src/features/vector-backend/qdrant.js:1192`). |
| **BM25 / BM25+** | Score lexical : fréquence saturée, normalisée par la longueur, pondérée par la rareté (IDF). | BM25+ avec `log(1+tf)`, `k1=1.5`, `b=0.75`, `delta=0.5`, bonus de couverture +10 % (`src/features/keyword-search/bm25-scorer.js:30-32, 680-725`). |
| **IDF** | Rareté d'un terme : `log((N−df+0.5)/(df+0.5))`. | `max(0, log(...)) + delta` (`src/features/keyword-search/bm25-scorer.js:518-526`), sur les candidats ou sur tout le corpus (`src/features/vector-backend/corpus-stats.js:183-205`). |
| **Vecteur sparse** | Vecteur creux `{indices, values}` : seuls les termes présents sont stockés. | Qdrant : tokens du texte + mots-clés hachés FNV-1a 32 bits, TF brut en valeur (`src/features/vector-backend/sparse-vector-encoder.js:29-36, 56-84`) ; l'IDF est délégué à Qdrant via `modifier: 'idf'` (`src/features/vector-backend/builtin-qdrant.js:556`). |
| **RRF** | Fusion par rang : `Σ 1/(k + rang)` sur plusieurs listes. | Trois mécanismes distincts : RRF natif Qdrant (`src/features/vector-backend/builtin-qdrant.js:131-133, 1431-1451`), RRF client A2 puis re-score par signaux (`src/features/vector-backend/hybrid-search.js:278-374`), pondération linéaire (`:388-435`). |
| **Re-rank** | Réordonner les candidats avec un signal supplémentaire. | Re-rank BM25 des candidats ANN (A1), fusion/RRF (A2/A3), puis re-rank final EventBase à poids (`src/features/eventbase/eventbase-retrieval.js:180-191`), éventuellement délégué à Qdrant (opt-in). Aucun modèle *cross-encoder* ✅. |
| **Métadonnées / payload** | Champs associés à un point : importance, fraîcheur, mots-clés, modèle source. | Payload Qdrant (`importance`, `should_persist`, `source_window_end`, `keywords`, `embeddingSource/Model`, `src/features/vector-backend/builtin-qdrant.js:936-963`) ; métadonnées Vectra dans le store de chunks (`src/features/vector-backend/builtin-store.js:1-18`). |

**Écriture d'un souvenir** :
```text
Texte + mots-clés + métadonnées
  ├─(Standard)─► /api/vector/insert ou shim /chunks/insert ─► Vectra vectors/{source}/{collection}/{model}/
  └─(Qdrant)──► sparse FNV-1a+TF + chunkPayload + poinçon source/modèle
                ─► /api/plugins/similharity/chunks/insert ─► Qdrant dense + text_sparse (ou REST intégré)
```
Le passage unique est `insertVectorItems` (`src/features/vector-backend/vector-api.js:487-644`) : lots, file de débit et *hedge* y vivent, pas dans
les backends. Les backends implémentent `VectorBackend` (`src/features/vector-backend/backend-interface.js:18-214`) et sont choisis par
`settings.vector_backend` (défaut `qdrant`, `src/index.js:155`) avec repli `standard` (`src/features/vector-backend/backend-registry.js:367-378`).

**Lecture d'un souvenir** :
```text
Texte de requête
  ├─ searchPieces() : découpe selon la taille du fournisseur (500–6 000 « tokens » estimés)
  ├─ getQueryVector() : identité (provider, model, endpoint) ─► cache exact SHA-256 (LRU 256, single-flight)
  │                      ─► embedQuery (plugin ou WebView) ─► 1 retry
  └─ queryCollection() : A3 Qdrant natif | A2 hybride client | A1 BM25 sur ANN
        ─► EventBase : filtre importance → re-rank cosinus/importance/persistance/fraîcheur/ancre → coupe
```
Un texte trop long n'est pas tronqué : il est découpé en morceaux **tous** embeddés et cherchés, puis fusionnés par le
meilleur score (`src/features/embedding/search-pieces-core.js:60-67`, `src/features/eventbase/eventbase-retrieval.js:943-954`) ; le plafond
`eventbase_max_search_pieces` (défaut 4, `src/index.js:390`) ne garde que des morceaux espacés régulièrement
(`src/features/eventbase/eventbase-retrieval.js:408-448`). Constats négatifs : pas de HNSW/quantisation configurés (`src/features/vector-backend/builtin-qdrant.js:537-565`),
pas de *cross-encoder* ✅, pas de continuation ni de troncature partielle d'une réponse coupée (un « cut » est rejeté,
`src/features/llm-provider/completion-finish.js:11-17, 57-68` ; `src/features/eventbase/eventbase-extractor.js:130-139`), aucune dimension imposée par le code : le transport
intégré compare la dimension de la collection et celle du lot avant l'écriture (`src/features/vector-backend/builtin-qdrant.js:543-550, 855-867`), tandis que la voie plugin laisse Qdrant refuser puis traduit l'erreur (`src/features/vector-backend/qdrant.js:70-120`).

## 7.2 Embeddings : fournisseurs, formats, cache

### 7.2.1 Fournisseurs déclarés

| Id | Nom | Local ? | Modèle / URL / clé | Profil | `searchPieceTokens` | Requête |
|---|---|---|---|---:|---|
| `transformers` | Local (Transformers) | oui | aucun champ | non | 4000 | hébergé par ST ; le WebView ne l'embarque pas (`src/shared/embedding-sources.js:5-13`) |
| `ollama` | Ollama | oui | URL + modèle | optionnel | 2000 | WebView `/api/embeddings`, 1 texte/requête (`src/features/vector-backend/builtin-embedding.js:179-197`) |
| `vllm` | vLLM | oui | URL + modèle | non | 6000 | WebView `/v1/embeddings` (`src/features/vector-backend/builtin-embedding.js:66-68, 334-345`) |
| `llamacpp` | llama.cpp | oui | URL + modèle | obligatoire | 500 | WebView `/v1/embeddings` |
| `koboldcpp` | KoboldCPP | oui | URL + modèle | obligatoire | 500 | WebView `/v1/embeddings` |
| `custom` | Custom (OpenAI-compatible) | non | URL + modèle + clé | obligatoire | 6000 | WebView `/embeddings` + `Authorization` |
| `openrouter` | OpenRouter | non | modèle + clé ST | non | 6000 | WebView `https://openrouter.ai/api/v1/embeddings` |
| `electronhub` | Electron Hub (héritage) | non | modèle + clé | non | 6000 | WebView `/embeddings` ; non proposé dans l'UI |

Sources : `src/features/embedding/providers.js:34-125`, types de profil `src/features/embedding/embedding-profile-core.js:17-22`, UI à cinq choix
(`src/features/settings-panel/core-page-markup.js:84-91`), correspondance profil → fournisseur effectif (`src/features/settings-panel/connection-rows.js:142-159, 282-301`). Le
fournisseur effectif d'un profil est `ollama`, `llamacpp`, `koboldcpp` ou `custom`, jamais la chaîne
`connection_profile`. `resolveEmbeddingProfile()` lit URL, modèle et clé du profil (`src/features/embedding/providers.js:164-184`) ; un problème
(profil absent/incompatible, Similharity < 3.4.0, URL ou modèle manquant) bloque avant toute requête
(`src/features/embedding/embedding-profile-core.js:56-67, 84-105`). llama.cpp, KoboldCPP et Custom n'embeddent que par Similharity, qui transmet
l'**identifiant** de clé (`secret_id`) et non la clé (`src/features/embedding/embedding-profile-core.js:24-39`, `src/features/embedding/providers.js:346-352`) ; les
routes SillyTavern les refusent (`src/features/vector-backend/standard.js:355, 683`).

### 7.2.2 Où l'embedding s'exécute

- Hors TauriTavern, les routes plugin (`/get-embedding`, `/batch-embeddings`, `/chunks/*`) font appeler le fournisseur
  côté serveur (`src/features/embedding/query-embedding.js:71-97`). Dans TauriTavern, `installBuiltinSimilharityTransport()` installe un shim
  qui intercepte ces routes (`src/features/vector-backend/backend-registry.js:18-20` ; table `src/features/vector-backend/builtin-similharity.js:1230-1277`) et embedde dans le
  WebView via `builtin-embedding.js` pour `custom, electronhub, llamacpp, koboldcpp, vllm, ollama, openrouter`
  (`src/shared/embedding-sources.js:11-13`). `transformers` répond 501 sur ces routes avec Qdrant mais reste utilisable sur
  Standard, où TauriTavern embedde dans `/api/vector/query` (`src/features/embedding/providers.js:241-250`, `src/features/vector-backend/builtin-similharity.js:1011-1025`, `README.md:1204`).
- `canEmbedQueryTexts()` résume la matrice de la **route batch** : sur Standard sous TauriTavern, elle accepte aussi les sources WebView (`src/features/embedding/providers.js:241-250`) ; en revanche, la requête simple `embedQuery` de Standard ne renvoie un vecteur que pour les sources « côté client » (`custom`, `electronhub`, `src/shared/embedding-sources.js:5`), et `null` pour les autres, embeddées par l'hôte (`src/features/vector-backend/standard.js:562-566`). Le backend Qdrant, lui, demande toujours un embedding (`src/features/vector-backend/qdrant.js:1067-1080`), qui peut échouer en 501 si la source n'est pas embeddable dans le WebView.
- **Batching** : l'insert envoie 1 texte par requête pour `transformers/ollama/llamacpp/koboldcpp`, sinon
  `insert_batch_size` (défaut 50) (`src/features/vector-backend/vector-api.js:501-510`, `src/index.js:183`). Le shim WebView re-découpe les lots
  OpenAI-compatibles en **32 textes** (`src/features/vector-backend/builtin-embedding.js:22, 142-168`) et Ollama en **1 requête par texte**
  (`:179-197`). Qdrant découpe en outre les lots de 100 (`src/features/vector-backend/qdrant.js:547-553`). L'envoi groupé d'un
  `batch-embeddings` est délégué au plugin (`src/features/embedding/query-embedding.js:124-145`).
- **Format** : forme OpenAI (`data[].embedding`, tri par `index`) vérifiée nombre/longueur (`src/features/vector-backend/builtin-embedding.js:155-165`),
  Ollama `embedding[]` (`:191-193`), plugin `{embedding}`/`{embeddings}` (`src/features/embedding/query-embedding.js:115-117, 137-140`).

### 7.2.3 Identité, dimensions, compatibilité

- Clé de cache : `provider + model + endpoint + dimension + SHA-256(texte trimmé)` (`src/features/vector-backend/embedding-cache.js:73-75`) ; endpoint
  déduit du profil, de l'URL ollama/vLLM, d'OpenRouter ou d'Electron Hub (`src/features/vector-backend/vector-api.js:681-720`) ; sans identité de
  modèle lisible, pas de cache (`src/features/vector-backend/vector-api.js:729-738, 772-773`).
- Un changement de modèle/dimension casse la compatibilité : Qdrant refuse la mauvaise taille (`src/features/vector-backend/qdrant.js:70-103,
  618-623`), le shim vérifie la taille stockée contre celle du lot (`src/features/vector-backend/builtin-qdrant.js:543-550, 855-867`). Les résultats
  d'un autre modèle sont écartés : filtre `embeddingSource/Model` (`src/features/vector-backend/qdrant.js:250-269`) et filtre côté shim
  (`src/features/vector-backend/builtin-similharity.js:676-704`). À l'insertion, le poinçon d'un item importé est conservé, sinon remplacé par la
  source/modèle de la requête (`src/features/vector-backend/standard.js:371-387`, `src/features/vector-backend/builtin-qdrant.js:943-955`).
- **Texte long** : mesure majorante (1/caractère CJK, 1,3/mot latin, 1/lettre d'une autre écriture, au moins un quart
  des caractères non espacés) (`src/features/embedding/search-pieces-core.js:14-25`, `src/shared/text-windows.js:15, 34-35`), découpe aux fins de ligne,
  de phrase, puis aux espaces, puis en tranches (`src/features/embedding/search-pieces-core.js:27-67`).

### 7.2.4 Cache exact, lots, erreurs et débit

- Cache LRU 256 entrées (`src/features/vector-backend/embedding-cache.js:38, 105-112`), clé sans texte ni secret, SHA-256 (`:84-89`) ; sans
  `crypto.subtle`, contournement « bypassed » plutôt qu'une clé faible (`:78-80, 239-244`). Deux appelants du même texte
  partagent une requête en vol ; la requête n'est abandonnée que si tous les abonnés annulent (`:17-21, 264-299`).
  Compteurs de session, sans texte (`:49-50, 115-138`). Un HTTP 400 « input trop long » isole le texte fautif et
  retente les autres seuls (`:195-217`, test `tests/embedding-cache.test.js:172-188`).
- **Erreurs de configuration** : 401/403 ou clé refusée, même emballés dans un 500/502 Similharity, sont classés
  `invalid_model_config` et jamais retentés (`src/features/embedding/embedding-request-failure.js:26-50` ; test
  `tests/query-embedding-retry.test.js:88-99, 141-159`). **Requête** : un seul retry après 1 s ou `Retry-After`
  (plafonné 60 s), sauf erreur non retryable ou signal annulé (`src/features/vector-backend/vector-api.js:777-800`, `src/shared/retry.js:5-26`).
- **Insertion** : 4 tentatives, backoff 5 s → 8 s, `Retry-After` respecté (`src/features/vector-backend/vector-api.js:387-425`,
  `src/shared/constants.js:123-137`), et *hedge* optionnel : au-delà de `vector_hedge_after_ms` (défaut 15 s,
  `src/index.js:439`), requête identique sur connexion neuve, jusqu'à 3 *hedges*, la première gagne
  (`src/features/vector-backend/vector-api.js:217-384`). Hedge désactivé pour `transformers/ollama/llamacpp/koboldcpp` (`:520-535`), borné par un
  budget d'essais partagé (`:512-514, 557-559`). Erreurs classées `busy/unreachable/setup/server` pour l'UI
  (`src/features/vector-backend/embedding-failure.js:10-32`) ; Qdrant distingue stockage endommagé, absence de réponse et 5xx
  (`src/features/vector-backend/qdrant-failure.js:17-18, 47-58, 68-105`).
- **Débit** : file clé `embedding_provider + embedding_connection_profile_id` (`src/features/vector-backend/vector-api.js:116-131`) ; défaut
  `rate_limit_calls=60` sur 60 s (`src/index.js:173-174`). Exemptions : `transformers, ollama, llamacpp, koboldcpp`
  seulement (`src/features/vector-backend/vector-api.js:501, 618-621`) ; vLLM et Custom sont limités, bien que vLLM soit `local: true`
  (`src/features/embedding/providers.js:61`). Les **requêtes** (`getQueryVector`) ne passent pas par la file : la limite ne couvre que les
  insertions ✅.
- **Annulation et budgets** : chaque requête prend un signal (étape de *timed run*, `src/features/embedding/query-embedding.js:77-82`) ; un
  insert s'arrête à l'abort (`src/features/vector-backend/vector-api.js:518, 549, 571-584`). Budget de récupération par défaut 15 s (borné 3–120 s)
  (`src/shared/constants.js:60-70`) ; un embedding lent (≥ 2/3) est journalisé sans toast
  (`src/features/embedding/embedding-latency-warning.js:39-53, 90-105`). POST limités à 120 s (`src/features/vector-backend/standard.js:457-464`, `src/features/vector-backend/qdrant.js:595-600`),
  REST intégré à 60 s (`src/features/vector-backend/builtin-qdrant.js:28, 263-266`).

## 7.3 Backends vectoriels et stockage

### 7.3.1 Tableau comparatif

| Critère | Standard (Vectra) | Qdrant via Similharity | Qdrant via transport intégré |
|---|---|---|---|
| Implémentation | `standard.js` | `qdrant.js` | `builtin-qdrant.js` |
| Stockage | Vectra, `vectors/{source}/{collection}/{model}/` (`src/features/vector-backend/standard.js:503-506, 610-614`) ; métadonnées par le plugin/shim | serveur Qdrant, collections par chat ou `vecttauri_main` multi-locataires | REST Qdrant direct (`src/features/vector-backend/builtin-qdrant.js:251-340`) |
| Dense + sparse | dense seul | dense sans nom + `text_sparse` | idem |
| Hybridation | BM25 client ou fusion RRF/pondérée client | RRF Qdrant + cosinus relu | RRF Qdrant + cosinus relu |
| Re-rank serveur | non | opt-in formule Qdrant ≥ 1.13 (`src/features/vector-backend/qdrant.js:1296-1408`) | opt-in même contrat (`src/features/vector-backend/builtin-qdrant.js:1453-1564`) |
| Métadonnées | plugin/shim requis ; la route native ST ne stocke pas les mots-clés (`src/features/vector-backend/standard.js:361-364`) | payload Qdrant | payload Qdrant |
| Changements | non | Qdrant ≥ 1.8 via plugin 3.4.19 (`src/features/vector-backend/qdrant.js:67-68, 964`) | Qdrant ≥ 1.8 (`src/features/vector-backend/builtin-qdrant.js:122-129`) |
| Santé | `/api/vector/list` 200 ou 500 = OK (`src/features/vector-backend/standard.js:196-214`) | `/backend/health/qdrant` (`src/features/vector-backend/qdrant.js:411-425`) | `/collections` + version (`src/features/vector-backend/builtin-qdrant.js:455-506`) |

### 7.3.2 Chemins A1, A2, A3 — règles exactes

`hybridSideOf()` (`src/features/vector-backend/vector-api.js:843-846`) puis `queryCollection()` (`:916-946`) : **A3** si le backend déclare
`supportsHybridSearch()` (vrai pour Qdrant, `src/features/vector-backend/qdrant.js:1055-1057`) et `hybrid_native_prefer !== false` (défaut vrai,
`src/index.js:276`) ; **A2** sinon si `keyword_scoring_method === 'hybrid'` (défaut, `src/index.js:228`) ; **A1** sinon.
- Sur Qdrant, **Method est masqué dans l'UI** (`src/features/settings-panel/settings-panel.js:965-979`) : la fusion reste native, même avec une
  valeur `bm25` enregistrée ; dans le transport intégré, le `rrfK` client (défaut 60, `src/index.js:275`) n'est pas envoyé, `RRF_QUERY` reste la
  fusion RRF par défaut du serveur, commentée « constante 2 » (`src/features/vector-backend/builtin-qdrant.js:131-133`). La voie plugin transmet en revanche `rrfK` dans `hybridOptions` (`src/features/vector-backend/qdrant.js:1222-1226`). Sur Standard, EventBase
  force `keyword_scoring_method = eventbase_keyword_scoring_method || 'bm25'` (`src/features/eventbase/eventbase-search.js:29`) : A1 par
  défaut, A2 seulement si le réglage interne `eventbase_keyword_scoring_method` vaut `hybrid` — réglage non exposé dans l'UI, donc un cas théorique d'édition manuelle ; README 147 dit « toujours A1 », ce qui est vrai en usage normal.
- **A3** renvoie un **ordre RRF** mais un **score cosinus** : une requête dense parallèle récupère le cosinus réel
  (`src/features/vector-backend/qdrant.js:1194-1206, 1268-1286`), le score RRF restant dans `fusionScore` ; un hit purement lexical hors de la
  fenêtre dense obtient 0 et tombe sous tout seuil (`:1199-1205`). En multi-collections LoreBase, aucun cosinus n'est
  relu : scores RRF (`:1097-1133`). **A2** fusionne par RRF ou pondération (`src/features/vector-backend/hybrid-search.js:208-224`). **A1** combine
  `0,5×vecteur + 0,5×BM25 normalisé` (`src/features/vector-backend/vector-api.js:1055-1062`, `src/features/keyword-search/bm25-scorer.js:812-868`).
- Sans similarité fournie par l'hôte, le shim fabrique des scores dérivés du rang (`1 − i/N × 0,5`) et lève
  `scoresSynthetic` pour qu'ils ne soient pas lus comme des cosinus (`src/features/vector-backend/standard.js:663-677`, `src/features/vector-backend/builtin-similharity.js:631-636`).

### 7.3.3 Stockage et création des collections Qdrant

- `ensureCollection()` envoie `{vectors: {size, distance: 'Cosine'}}` et, si natif, `sparse_vectors: {text_sparse:
  {modifier: 'idf'}}` (`src/features/vector-backend/builtin-qdrant.js:555-556`) — **rien d'autre** (pas de HNSW, quantisation, `on_disk`) ✅. Une
  collection de mauvaise dimension est refusée (`:543-546`), une collection antérieure sans `text_sparse` aussi
  (`:521-551`).
- **Index de payload** : `INDEX_CONFIGS` crée `keyword/integer/bool/text` sur `keywords`, `text`, `hash`, `timestamp`,
  `importance`, `source_window_end`, `timeline_sort_key`, `should_persist`, etc. (`src/features/vector-backend/builtin-qdrant.js:342-365`), et des
  index de tenant `is_tenant: true` pour `content_type`, `type`, `sourceId` (`:342-345, 440-453`). Passe différentielle,
  index refusé signalé sans bloquer les autres (`:394-420`).
- **Upsert** : ID = hash ou UUID (`:221-231`), vecteurs `{'': dense, text_sparse: sparse}` si natif (`:933-934`),
  payload avec texte, hash, type, sourceId, poinçon, `timestamp`, `messageIndex`, `importance`, `keywords`,
  `should_persist` (`:936-963`) ; écriture sérialisée par collection (`:974-1016`, `builtin-write-order.js`).
- **Multi-locataires** : l'option `qdrant_multitenancy`, **désactivée par défaut** (`src/index.js:165`), fait vivre toutes les collections dans une collection partagée (`vecttauri_main` par défaut, ou `qdrant_shared_collection`). Quand elle est désactivée, chaque collection a sa propre collection Qdrant (`src/features/vector-backend/qdrant-target.js:64-69`) ;
  chaque point porte `content_type = collectionId` et chaque requête un filtre (`src/features/vector-backend/qdrant-target.js:12-21, 64-69`,
  `src/features/vector-backend/qdrant.js:572-575`) ; la recherche multi-collections filtre sur `content_type_any` (`src/features/vector-backend/qdrant-target.js:19-21`,
  `src/features/vector-backend/qdrant.js:1117`). Le commentaire `src/features/vector-backend/qdrant.js:11` cite encore `vectfox_main`, obsolète face au constant
  `vecttauri_main` (`src/features/vector-backend/qdrant-target.js:12-14`).
- **Verrou de tokenizer** : les sparse sont hachés dans la tokenisation CJK active ; un point « sentinelle » stocke
  `cjk_tokenizer_mode`, comparé avant chaque recherche hybrid, avec demande de revenir en arrière en cas de mismatch
  (`src/features/vector-backend/tokenizer-lock.js:1-14, 70-101`, `src/features/vector-backend/qdrant.js:132-167, 1170-1174`). À l'insertion, le mode effectif est estampillé,
  un mode différent refusé (`src/features/vector-backend/builtin-qdrant.js:877-921`, `src/features/vector-backend/qdrant.js:539-545, 625-629`), et le verrou est **par tenant**
  dans une collection partagée (`src/features/vector-backend/builtin-qdrant.js:606-612, 692-704`) — README 470 dit « chaque collection », précision
  manquante.
- **Lecture des hash** : paginée par `VECTOR_LIST_LIMIT` (10000, `src/shared/constants.js:39`) ; un 404 est une absence
  prouvée marquée `collectionAbsent`, tout autre échec lève pour ne jamais faire croire à une suppression
  (`src/features/vector-backend/standard.js:121-142, 230-286`, `src/features/vector-backend/qdrant.js:491-518`).

### 7.3.4 Re-rank final

- **JS EventBase** : `w_cosine×similarité + w_importance×importance/10 + w_persist×persist + w_recency×fraîcheur +
  bonus d'ancre`, poids par défaut 0,55/0,20/0,15/0,10 normalisés, ancre 0,20 (`src/features/eventbase/eventbase-retrieval.js:121-191`,
  `src/index.js:444-447, 452-455`) ; la similarité lue est `vectorScore` sinon `score` (`src/features/eventbase/eventbase-search.js:40-44`).
- **Qdrant** : `hybridQueryWithRerank()` (Qdrant ≥ 1.13) applique une formule `cosinus?, importance/10, persist,
  exp_decay fraîcheur` ; **le terme « cosinus » reçoit en réalité le score RRF `$score`** (`src/features/vector-backend/builtin-qdrant.js:1469-1481,
  1513-1530`). D'où `eventbase_native_rerank` **off par défaut** (`src/index.js:483`, migration forcée
  `src/app/settings-migration-forced-values.js:39-44`) et une corrélation de Spearman jugée insuffisante
  (`Doc/technical/hybrid-backend-comparison.md:151-153`). Échec → repli sur `hybridQuery()` puis re-rank JS
  (`src/features/vector-backend/qdrant.js:1394-1407`).

## 7.4 Moteur de recherche : tokenisation, BM25, hybride, RRF

### 7.4.1 Tokenisation

- **Modes** : `intl` (défaut), `jieba`, `jieba_tw`, `tiny_segmenter`, `korean`, `others` (`src/features/keyword-search/language-modes.js:19-26, 32`),
  chacun avec ses mots vides (en, zh-Hans, zh-Hant, ja, ko) (`:20-25, 38`).
- **Scripts segmentés** (han, kana, hangul, thaï, lao, birman, khmer) : `Intl.Segmenter` avec locale déduite, fusion des
  suites de caractères isolés pour garder les noms propres, repli en bigrammes si l'API manque
  (`src/features/keyword-search/script-segmentation.js:22-34, 79-94` ; `src/features/keyword-search/bm25-scorer.js:900-951, 992-1037`). **Jieba** : WASM/dictionnaires fournis
  dans `src/vendor/`, chargement paresseux, chaque étape bornée à 30 s, retombée sur `intl` en cas d'échec en exposant le
  mode réellement utilisé (`src/features/keyword-search/bm25-scorer.js:36-49, 65-87, 109-120`).
- **Latin** : minuscules, séparation sur tout caractère non lettre/marque/chiffre/underscore (`\p{M}` conservé), longueur
  ≥ 2, mots vides puis Porter (`src/features/keyword-search/bm25-scorer.js:299-421, 433-474`, `src/features/keyword-search/script-segmentation.js:28-34`). Mots de ≤ 3
  caractères et nombres non stemmés (`src/features/keyword-search/bm25-scorer.js:419-421`). **Mots-clés de requête** : 30/50/70 selon le niveau
  (`src/features/keyword-search/query-keyword-extractor.js:14-18`), CJK prioritaires, ancres des 240 premiers caractères puis contexte, +10 places
  latines si le budget CJK est plein (`:71-104`), même découpage que l'index (`:34-65`).

### 7.4.2 BM25+ réellement calculé

- Par terme : `idf × (tf×(k1+1)) / (tf + k1×(1−b+b×docLen/avgDocLen))`, `tf = log(1+tf_brut)` (`src/features/keyword-search/bm25-scorer.js:680-715`) ;
  IDF `max(0, log((N−df+0.5)/(df+0.5))) + 0.5` (`:518-526`). Indexation : TF réels (`dedupe:false`), longueur = tokens de
  contenu (`:602-649`). En A2 seulement, titres et mots-clés dupliqués ×4 sans compter dans la longueur (`:619-636`,
  `src/features/vector-backend/hybrid-search.js:200-206`). Bonus de couverture : `× (1 + 0,1×couverture)` (`:717-722`).
- **IDF corpus** : `corpusStats` remplace l'IDF local si fourni ; un terme absent de la carte (titre/mot-clé) retombe
  sur l'IDF des candidats (`src/features/keyword-search/bm25-scorer.js:542-551, 654-661`) ; sinon IDF sur les seuls candidats (`:663-665`).
- **A1** : suréchantillonnage `min(100, max(10, 2×topK))` (`:877-879`), re-rank puis coupe à `topK`
  (`src/features/vector-backend/vector-api.js:1063`) ; jetons extraits puis stemmés hors CJK (`src/features/vector-backend/vector-api.js:1020-1023`). **A2** : même extraction,
  avec repli `tokenize()` si vide (`src/features/vector-backend/hybrid-search.js:480-488`). `applyBM25Scoring()` accepte des jetons pré-tokenisés
  (`src/features/keyword-search/bm25-scorer.js:812-838`).

### 7.4.3 Fusion hybride côté client (A2)

- Candidats élargis à `min(3×topK, 100)` (`src/features/vector-backend/hybrid-search.js:129-170`), BM25+ sur ces seuls candidats (`:172-206`), puis
  fusion RRF (`rrfK=60`) ou pondérée (`:208-224`). **RRF client** : accumulation `Σ 1/(k+rang+1)`, tri par RRF brut,
  puis **re-score d'affichage** : BM25 écrasé par `s/(s+3)`, mélange `0,55×vecteur + 0,45×texte` avec bonus « double
  signal » jusqu'à +8 %, unilatéraux `0,55×`/`0,60×`, rang RRF pesant 5–10 % (`src/features/vector-backend/hybrid-search.js:278-374`) ; l'ordre
  final est donc un re-score, pas le RRF pur (`Doc/technical/hybrid-backend-comparison.md:78` ; test
  `tests/hybrid-search.test.js:290-309`). Pondération : min-max des deux listes puis `α×vecteur + β×texte`, α/β 0,5/0,5
  par défaut (`src/index.js:273-274`), sensible aux extrêmes du lot (`src/features/vector-backend/hybrid-search.js:388-456`).
- Un échec du natif retombe **une seule fois** sur la fusion client (`src/features/vector-backend/hybrid-search.js:70-102`) ; le backend ne dégrade
  pas de lui-même (`src/features/vector-backend/qdrant.js:1253-1257`).

### 7.4.4 Recherche native Qdrant (A3)

- Verrou tokenizer puis sparse de requête (`src/features/vector-backend/qdrant.js:1175-1183`) ; bras dense `4×topK`, bras sparse `4×topK` sur
  `text_sparse`, fusion `{fusion: 'rrf'}` (`src/features/vector-backend/builtin-qdrant.js:1439-1448`), filtre de tenant (`src/features/vector-backend/qdrant.js:1235-1236`).
  Le transport intégré n'envoie ni `k` ni poids : `rrfK` et les poids y sont ignorés
  (`src/features/vector-backend/builtin-qdrant.js:131-133, 1437-1448` ; test `tests/builtin-qdrant.test.js:648-709`) ; la voie plugin transmet en revanche `rrfK` (`src/features/vector-backend/qdrant.js:1222-1226`). Score cosinus relu en
  parallèle (`src/features/vector-backend/qdrant.js:1206, 1271-1285`), `vectorScore/textScore/fusionScore` conservés.
- Sparse : indices FNV-1a 32 bits, valeurs TF, collisions additionnées (`src/features/vector-backend/sparse-vector-encoder.js:56-84`) ; collision
  < 0,5 % sur 5 000 jetons (`tests/sparse-vector-encoder.test.js:136-138`), TF accumulé (`:68-76`). Sur A3, seuls TF et
  l'IDF Qdrant contribuent : `k1/b`/bonus du BM25+ client ne sont pas transmis ◐.

### 7.4.5 IDF sur tout le corpus (A1/A2)

`bm25_use_corpus_idf` (défaut vrai, `src/index.js:242`) : `getCorpusStats()` lit **toutes** les pages (`FETCH_LIMIT=10000`,
`readEveryPage`), tokenise par tranches (250 chunks ou 40 ms), calcule `df` dédupliqué par document et la longueur moyenne
brute (`src/features/vector-backend/corpus-stats.js:124-134, 295-369`). Cache par `collection+backend+mode`, *stale-while-rebuild* après 256 écritures
ou 10 minutes (`:51-52, 97-105, 212-219`). Écritures/suppressions incrémentent un compteur sale
(`src/features/vector-backend/vector-api.js:57-65, 635-637, 663-665`), purge vide le cache (`:1249-1255`), export l'invalide
(`src/features/collections/collection-export.js:963`). Sans plugin, `null` et repli sur l'IDF local (`src/features/vector-backend/corpus-stats.js:262-269`,
`src/features/vector-backend/vector-api.js:1037-1053`). L'IDF d'A3 est calculé par Qdrant sur l'index sparse ◐.

## 7.5 Couche LLM : appels, validation, files, erreurs

### 7.5.1 Fournisseurs et profils

- Trois voies : **OpenRouter manuel** et **vLLM/Custom manuel** via le proxy ST `/api/backends/chat-completions/generate`
  (`src/features/llm-provider/llm-provider-call.js:482-527`), et **profil SillyTavern** `connection_profile`, chat ou text completion
  (`src/features/llm-provider/connection-profile-core.js:133-145`). Tout autre fournisseur est refusé (`src/features/llm-provider/llm-connection.js:34-67`). Validation
  précoce : modèle, clé OpenRouter (indicateur masqué), URL vLLM, profil utilisable (`src/features/llm-provider/llm-connection.js:44-67`,
  `src/features/llm-provider/llm-config-validation.js:29-57`) ; Agent Mode peut hériter de la connexion EventBase (`src/features/llm-provider/inherited-connection.js:33-53`).
- **Payload profil** : liste blanche fermée (`temperature`, `max_completion_tokens`, `reasoning_effort`,
  `custom_include_body`, `response_format` en chat ; `temperature`, `num_predict`, `n_predict` en text) — aucune URL,
  en-tête ou clé substituable (`src/features/llm-provider/connection-profile-core.js:18-29, 104-117`) ; un 401/403 ou une clé refusée est
  `model_config`, pas `auth`, car un retry échouerait pareil (`:184-195`).
- **Reasoning** : style global (`resolveModelParameterStyle`, `src/features/llm-provider/llm-provider-call.js:320-336`) : `should_send_temperature`
  (défaut vrai) ; `should_use_max_completion_tokens` (défaut faux) choisit `max_completion_tokens` sinon `max_tokens` ;
  `reasoning_effort` = `'none'` par défaut, `'minimal'` si l'ancien interrupteur exige la réflexion, `null` (omis, « model
  default ») si configuré. Envoyé en champ racine et répété dans `custom_include_body` sur la route Custom ; pour
  DeepSeek avec `none`, ajout de `thinking:{type:'disabled'}` et `reasoning:{effort:'none'}`
  (`src/features/llm-provider/connection-profile-core.js:84-102`), car ST ne transmet le champ racine que pour une liste de modèles connus
  (`src/features/llm-provider/llm-provider-call.js:493-506`). Tests : `tests/llm-provider-call.test.js:172-237, 528-579`.

### 7.5.2 Construction et format JSON

- Corps manuel : `{type:'quiet', model, messages, [tokenLimit]: maxTokens, temperature?, response_format?,
  reasoning_effort?}` + `chat_completion_source`/`custom_url` (`src/features/llm-provider/llm-provider-call.js:482-508`). `quiet` empêche
  TauriTavern d'écrire une erreur en réponse assistant ; une réponse `tauritavern-error-…` est tout de même détectée
  (`:480-481, 567-588`).
- **JSON** : Agent Mode et StoryArc appellent `callLlmForJson()` avec `responseFormat:{type:'json_object'}` et
  température 0,2 (`src/features/eventbase/agentic-retrieval.js:890-912`). EventBase n'envoie **pas** `response_format`, car forcer un objet
  supprimerait le tableau d'événements (`src/features/eventbase/eventbase-extractor.js:171-173`). Comme ST ne transmet pas toujours
  `response_format`, le code retire inconditionnellement les blocs de raisonnement et les fences, parse, puis extrait
  le premier JSON équilibré en citant la fin de réponse (`src/features/eventbase/agentic-retrieval.js:925-950`). Le parseur EventBase tolère
  fences, prose, objets uniques, tableaux multiples, ignore les enregistrements cassés et déduplique
  (`src/features/llm-provider/llm-provider-call.js:1027-1113`), après retrait d'un éventuel bloc de raisonnement (`</think>`, `</thinking>`, `</thought>`, `</reasoning>`) (`:951-970`).
- **Réponse coupée** : `finish_reason` hors `stop/end_turn/tool_calls/function_call` = « cut »
  (`src/features/llm-provider/completion-finish.js:11-17, 57-68`). EventBase transforme tout cut en échec de fenêtre et détecte aussi un JSON
  resté ouvert sans `finish_reason` (`src/features/eventbase/eventbase-extractor.js:130-139, 153-169, 628-640`). Aucune continuation.

### 7.5.3 Validation, erreurs, disjoncteur

- Réponse sans texte : classification ordonnée — budget de tokens épuisé en raisonnement (`model_config`,
  `isTokenLimitSpent`), erreur de modèle dans le corps, rejet amont distingué d'une erreur serveur, puis « aucun
  texte » (`src/features/llm-provider/llm-provider-call.js:807-915`). Un `finish_reason: length` avec contenu vide est une erreur de configuration
  permanente, pas une fenêtre vide (`:813-848`). Types neutres : `auth`, `model_config`, `connection`, `http`,
  `upstream_error`, `empty`, `parse`, `circuit_open`, plus `budget` (`:61-80, 92-101`), remappés par chaque
  fonctionnalité (`src/features/eventbase/eventbase-extractor.js:100-115`). Les 401/403 ne deviennent `auth` que si `authBranch` est actif
  (le planificateur Agent Mode le désactive, `src/features/eventbase/agentic-retrieval.js:888-912`).
- **Disjoncteur** par (connexion, modèle) : ouverture après 5 échecs classés pour 60 s, immédiate sur `model_config`,
  essai unique en half-open (`src/features/llm-provider/llm-provider-call.js:104-126, 162-210`) ; abandons appelant, timeouts et annulations ne
  comptent pas (`:112-123`).
- **Retries** : aucun retry HTTP dans `postChatCompletion`. EventBase renvoie les fenêtres échouées en 2 passes après
  5 s puis 10 s (`src/features/eventbase/eventbase-workflow.js:58, 1319-1345`) et peut découper une fenêtre sur timeout (option
  `eventbase_timeout_split_limit`, désactivée par défaut, `src/features/eventbase/eventbase-workflow.js:742-746`,
  `src/features/eventbase/eventbase-extractor.js:466-484`) ; Agent Mode retombe sur la pré-recherche ; budget épuisé = arrêt
  (`src/shared/non-retryable-error.js:1-22`). **Connectivité** : erreur de connexion classée `connection`, rejet amont
  `upstream_error`, 400/404/422 non retryables (`:1-22`).

### 7.5.4 Files, débit, timeouts, annulation

- **File modèle** par connexion : profil par ID, vLLM par URL, sinon nom du fournisseur (`src/features/llm-provider/model-call-queue.js:39-68`).
  Limite `generation_rate_limit_calls`/`_interval` (défaut 60/60 s, `src/index.js:179-180`), appels urgents prioritaires
  avec 7 places réservées (`src/features/llm-provider/model-call-queue.js:16-29`). Utilisée par Agent Mode, StoryArc, LoreBase, EventBase et Story
  State (`src/features/eventbase/agentic-retrieval.js:366-390, 579-592`, `src/features/eventbase/story-arc-links.js:245, 264`, `src/features/lorebase/lorebase-connection.js:113-118`,
  `src/features/eventbase/eventbase-extractor.js:353-358`, `src/features/vecttauri/story-state.js:437`). Un signal annulé pendant l'attente quitte la file sans
  requête (`src/shared/call-queue.js:16-19, 106-148`).
- **Timeouts** : EventBase 60 s par défaut, adaptatif optionnel (`src/features/eventbase/eventbase-extractor.js:66-68, 233-244`) ; planner Agent
  Mode 30 s, requêtes 10 s (`src/shared/constants.js:79-82`, `src/index.js:517-518`) ; LoreBase/Jev 30 s
  (`src/features/lorebase/lorebase-reply-core.js:66`) ; test de connexion 60 s (`src/features/llm-provider/connection-test.js:12-14`). Le signal combine timeout et
  signal d'étape (`ownRequestSignal`, `src/features/llm-provider/llm-call-report.js:91-101`) ; l'annulation appelant n'est pas classée panne
  fournisseur (`:120-125`). TauriTavern renvoie les timeouts en `AbortError`, convertis en `TimeoutError`
  (`src/features/llm-provider/connection-profile-core.js:170-177`, `src/features/llm-provider/llm-provider-call.js:555-565`).

### 7.5.5 Rapport de fin d'appel, usage, callback

Chaque appel envoyé est rapporté une fois : feature, connexion, provider/modèle, durée, issue
(`ok/timed-out/cancelled/failed`), tokens et fin (`src/features/llm-provider/llm-provider-call.js:444-465`, `src/features/llm-provider/llm-call-report.js:13-57`).
`cached_tokens`/`reasoning_tokens` viennent des détails fournisseur (`src/features/llm-provider/llm-provider-call.js:786-794`) ; les cumuls ne
double-comptent pas cache/raisonnement (`src/features/llm-provider/llm-call-report.js:193-220`) ; historique borné à 100 appels (`:152-175`).
Callback public `vectfox_llm_call_finished` (`src/features/public-api/public-api-core.js:26`, `src/features/public-api/public-api.js:378-387`) branché au démarrage
(`src/index.js:134`) ; payload sans clé ni ID de clé (`src/features/public-api/public-api-core.js:174-190`). Un marqueur optionnel est posé sur
le signal HTTP pour les trackers externes (`src/features/public-api/public-api.js:393-395`, `src/index.js:135`). Un callback qui lève n'échoue
jamais l'appel (`src/features/llm-provider/llm-call-report.js:227-235`).

## 7.6 Coûts et sécurité des clés

### 7.6.1 Ce qui est compté

- **Embeddings** : compteurs de session (requêtes, textes, échecs, durée, tokens **rapportés par le fournisseur**), aucun
  tarif en USD, aucune estimation depuis le texte, appels côté hôte exclus (`src/features/vector-backend/embedding-usage.js:5-30, 98-121, 130-183`).
  Tokens lus de `usage.prompt_tokens`/`input_tokens`/`total_tokens` ou `prompt_eval_count` d'Ollama (`:113-121`). Hors
  du registre de dépenses (`:14-17`).
- **Appels LLM** : coût connu seulement si le fournisseur le renvoie (`usage.cost` OpenRouter, appliqué quand le provider
  de la route est `openrouter`, `src/features/llm-provider/llm-provider-call.js:770-776`) ; sinon seuls les tokens sont comptés.
- **Plafonds locaux** : si `llm_daily_limit_usd`/`llm_monthly_limit_usd` > 0, réserve `llm_call_reserve_usd` débitée
  dans un registre `localStorage` par compte et date UTC sous Web Lock avant l'envoi ; le coût réel remplace la réserve
  (ou reste la réserve si prix inconnu) ; sans Web Locks, appels bloqués (`src/features/llm-provider/model-spending.js:11-18, 61-109`,
  `src/index.js:413-415, 559`, `README.md:507-509`). Ne couvre ni le RP ni les embeddings, ne garantit pas la facture.
- **Estimations** : « Estimate full read » calcule appels et tokens d'entrée/sortie des fenêtres planifiées au tokenizer
  de l'hôte (ou estimation par octets), tarifs saisis ou catalogue OpenRouter si correspondance exacte ; suppose toutes
  les sorties au plafond et exclut embeddings, retries, remises et surcoûts (`src/features/eventbase/extraction-preview.js:38-52`,
  `src/shared/extraction-model.js:8-12, 58`, `src/features/eventbase/content-vectorizer.js:1213-1241`). Le routage « short excerpt » (≤ 2 messages, ≤ 1 000
  caractères, sauf raisonnement/flashback/mots sensibles) utilise un profil secondaire mais les tarifs du modèle
  principal pour l'estimation (`src/features/eventbase/eventbase-extractor.js:590-606`, `src/features/eventbase/extraction-preview.js:49-50`, `README.md:505`).

### 7.6.2 Clés API

- **Côté client, présence seulement** : OpenRouter et Custom passent par ST et les slots de secrets ; les getters
  renvoient une valeur masquée (`src/shared/api-keys.js:6-57, 145-177`). Embeddings et appels manuels passent par les routes proxy
  ST ou le plugin, qui lisent la vraie clé côté serveur (`src/features/vector-backend/vector-api.js:24-26`, `src/features/llm-provider/llm-provider-call.js:337-346`). Profil :
  seule la clé ID est transmise (`src/features/embedding/providers.js:346-352`, `src/sillytavern/connection-profiles.js:146-150`).
- **TauriTavern** : le WebView ne voit que des clés masquées ; le shim garde sa propre copie d'une clé collée dans une
  boîte VectTauri, dans le store d'extension `__vecttauri_credentials` (`src/features/vector-backend/builtin-credentials.js:14-29, 59-68`,
  `src/features/settings-panel/api-key-boxes.js:35-63`) ; `/api/secrets/find` est refusé et non utilisé sous TauriTavern (`:95-118`). Choix assumé :
  l'embedding WebView, Jev et Qdrant Cloud ont besoin d'une clé lisible (Qdrant `:161-173`) ; jamais de valeur masquée
  renvoyée comme clé (`:150-159`).
- **Journalisation** : URL Qdrant expurgée, clé remplacée par `[key stored]` (`src/features/vector-backend/qdrant.js:391-393`) ; erreurs passées par
  `redactKeyMaterial`/`redactUrl` (`src/shared/server-error-text.js:31-43`, `src/features/vector-backend/builtin-safety.js:99-108`) ; une erreur de clé Qdrant
  ne contient jamais la clé (test `tests/builtin-qdrant.test.js:314-336`). En-têtes à caractères de contrôle refusés
  (`src/features/vector-backend/builtin-safety.js:60-75`). Redirections interdites pour l'en-tête `api-key`, avec repli `/proxy/<URL>` puis
  `tauri-plugin-http` sans redirection (`src/features/vector-backend/builtin-qdrant.js:144-205` ; tests `tests/builtin-qdrant.test.js:120-155,
  203-283`).

## 7.7 Ordres d'exécution internes

**Insertion.** 1) `insertVectorItems` choisit le backend (`src/features/vector-backend/vector-api.js:487-488`). 2) Calcule les sources locales et
`BATCH_SIZE` (1 pour elles, sinon `insert_batch_size`), découpe, lit le budget partagé (`:501-514`). 3) Par lot : tour de
file d'embedding (sauf local), puis `retry()` avec `callWithHedge()` ou appel direct (`:539-631`). 4) Le backend
reconstruit les paramètres fournisseur + profil (`src/features/vector-backend/standard.js:69-108`, `src/features/vector-backend/qdrant.js:331-355`) ; Qdrant encode le sparse,
verrouille le tokenizer et envoie (`src/features/vector-backend/qdrant.js:520-611`), le transport intégré garantit collection/index/sentinelle puis
upsert dense+sparse (`src/features/vector-backend/builtin-qdrant.js:869-967`), Standard passe par le plugin ou la route native. 5) Succès : métriques,
compteur IDF sali, cache Core Facts invalidé (`src/features/vector-backend/vector-api.js:633-638`) ; le registre de collection est enregistré un cran au-dessus, dans `insertEvents` (`src/features/eventbase/eventbase-store.js:576-589`).

**Recherche d'un texte.** 1) Découpe éventuelle (`src/features/eventbase/eventbase-retrieval.js:432-448`) et déduplication (`:954`).
2) `getQueryVector()` : identité → cache (`embeddingFromCacheOr`) → `embedWithOneRetry(backend.embedQuery)` → plugin
`/get-embedding` ou shim (`src/features/vector-backend/vector-api.js:764-800`, `src/features/embedding/query-embedding.js:106-122`) ; usage compté par requête réellement
envoyée (`src/features/embedding/query-embedding.js:93-95`, `src/features/vector-backend/builtin-embedding.js:129-138`). 3) `queryCollection()` résout backend/ID nu
(`src/features/vector-backend/vector-api.js:889-902`), embedde si nécessaire (`:907-914`), choisit A1/A2/A3 (`:922-946`). 4) A3 : prefetch
dense+sparse `4×topK`, filtre locataire, RRF Qdrant, cosinus parallèle, tri RRF avec score cosinus
(`src/features/vector-backend/qdrant.js:1160-1293`, `src/features/vector-backend/builtin-qdrant.js:1431-1451`) ; A1/A2 : ANN suréchantillonné puis BM25/fusion
(`src/features/vector-backend/vector-api.js:948-987`, `src/features/vector-backend/hybrid-search.js:116-261`). 5) Retour enrichi (`score`, `vectorScore`, `bm25Score`,
`normalizedBM25`, `fusionScore`, `scoresSynthetic`) (`src/features/vector-backend/vector-api.js:998-1064`, `src/features/vector-backend/hybrid-search.js:244-260`) ; EventBase
applique ensuite filtre d'importance, re-rank et coupe (`src/features/eventbase/eventbase-retrieval.js:1042-1090`). 6) Échec : `recordError`,
invalidation de santé, propagation ; un signal annulé n'est pas une panne (`src/features/vector-backend/vector-api.js:95-104, 963-966`,
`src/features/vector-backend/hybrid-search.js:80-90, 146-154`).

**Appel LLM.** 1) Résolution de la connexion et du style (`src/features/llm-provider/llm-connection.js:34-67`, `src/features/llm-provider/llm-provider-call.js:320-336`).
2) Vérification feature/signal puis réservation de budget (`src/features/llm-provider/llm-provider-call.js:406-419`). 3) Branche profil ou manuelle :
contrôle du profil, overrides en liste blanche, porte du disjoncteur, corps, `ownRequestSignal`
(`:420-430, 699-724, 510-524`). 4) Réponse : erreurs HTTP/amont, `_recordReply` (usage, fin, cut, coût OpenRouter),
texte, classification d'une réponse vide, retour `{content, finishReason, cutReason, usage, data}`
(`:530-553, 754-766, 770-794, 807-915`). 5) `finally` : disjoncteur, rapport de fin, solde de la réservation
(`:431-441`).

## 7.8 Limites et écarts entre README et code

| # | Point README | Code / preuve | Verdict |
|---|---|---|---|
| 1 | A3 « RRF côté serveur, en un seul appel » (`README.md:134`) | Deux appels du client au plugin : `hybrid-query` (RRF + dense + sparse) puis `chunks/query` dense pour le cosinus (`src/features/vector-backend/qdrant.js:1206, 1258-1272`). Le RRF tient en un appel ; en multi-collections LoreBase, un seul appel suffit (`qdrant.js:1097-1133`). | **Écart** : un seul appel pour le RRF, deux pour le cosinus |
| 2 | « Les fournisseurs locaux ne sont jamais limités » (`README.md:413`) | Exemptés : transformers, ollama, llamacpp, koboldcpp (`src/features/vector-backend/vector-api.js:501, 618-621`) ; vLLM/Custom limités, vLLM pourtant `local:true` (`src/features/embedding/providers.js:61`) | **Écart de formulation** ; défaut 60/60 s non dit (`src/index.js:173-174`) |
| 3 | Limite « des appels d'embedding » (`README.md:413`) | File seulement sur les insertions (`src/features/vector-backend/vector-api.js:618-625`) ; les requêtes ne l'utilisent pas | **Limite non documentée** |
| 4 | Hedge « une requête muette depuis 15 s est renvoyée » (`README.md:416`) | Hedge uniquement à l'insertion (`src/features/vector-backend/vector-api.js:571-581`) ; l'embedding de requête n'a qu'un retry après échec (`:777-799`) ; la recherche vectorielle elle-même n'est ni retentée ni hedgée (`src/shared/constants.js:50-62`) | **Limite non documentée** |
| 5 | Method BM25/Hybrid à l'utilisateur (`README.md:460`) | Sur Qdrant, sélecteur masqué, A3 forcé tant que `hybrid_native_prefer` n'est pas faux, réglage sans UI (`src/features/settings-panel/settings-panel.js:965-979`, `src/features/vector-backend/vector-api.js:843-846`) | **Nuance** : vrai sur Standard, sans effet sur Qdrant |
| 6 | Tokenizer verrouillé « dans chaque collection Qdrant » (`README.md:470`) | Verrou par collection **ou par tenant** en collection partagée (`src/features/vector-backend/builtin-qdrant.js:606-612, 885-920`) | **Précision manquante** |
| 7 | `transformers` avec Qdrant (`README.md:1204`) | 501 sur `/get-embedding` et `/batch-embeddings` ; OK sur Standard (`src/features/embedding/providers.js:241-250`, `src/features/vector-backend/builtin-similharity.js:1011-1025`) | **Confirmé** |
| 8 | `RRF K` « 60 typique » (`README.md:464`) | Client A2 : 60 (`src/index.js:275`) ; transport intégré : constante serveur non transmise (`src/features/vector-backend/builtin-qdrant.js:131-133`) ; voie plugin : `rrfK` transmis (`src/features/vector-backend/qdrant.js:1222-1226`) | **Nuance** |
| 9 | `Re-rank in Qdrant` ne classe pas comme le JS (`README.md:444`) | Commentaire et mesure Spearman 0,65/0,72 (`src/features/vector-backend/builtin-qdrant.js:1469-1481`), migration off (`src/app/settings-migration-forced-values.js:39-44`) | **Confirmé** |
| 10 | `vecttauri_main` (`README.md:401`) | Constant `vecttauri_main` (`src/features/vector-backend/qdrant-target.js:12-14`) ; commentaire `src/features/vector-backend/qdrant.js:11` cite encore `vectfox_main` | **Commentaire obsolète** |
| 11 | Cache 256, clé provider+model+endpoint+dimension+empreinte (`README.md:418`) | Exact (`src/features/vector-backend/embedding-cache.js:38, 73-75`) ; bypass sans SubtleCrypto (`:78-80, 240-244`) | **Confirmé**, limite non dite |
| 12 | Estimation de coût (`README.md:938`) | Tarifs OpenRouter si correspondance exacte, sinon saisis ; sorties au plafond ; embeddings/retries/liens exclus (`src/features/eventbase/extraction-preview.js:38-52`) | **Confirmé** |
| 13 | Compteurs d'embeddings, dédoublonnage WebView/hôte (`README.md:338-340`) | Dé-doublonnage par `__TAURI_RUNNING__` (`src/features/vector-backend/embedding-usage.js:204-212`) ; non validé sur hôte réel selon la doc | **Non vérifié** ○ |
| 14 | HNSW/Qdrant avancé | Aucune option HNSW dans le code ; performance ANN = réglage par défaut du serveur Qdrant | **Non vérifié** ○ (hors dépôt) |
| 15 | Fournisseurs d'embeddings : « SillyTavern profile, Transformers, Ollama, OpenRouter, vLLM » (`README.md:409`) | Le code en déclare 8 : `transformers`, `ollama`, `vllm`, `llamacpp`, `koboldcpp`, `custom`, `openrouter`, `electronhub` (`src/features/embedding/providers.js:34-125`) ; l'UI en expose 5, les autres passent par un profil ; `electronhub` est un héritage non proposé | **Documentation incomplète** |
| 16 | EventBase sur Standard « utilise toujours A1 (BM25) » (`README.md:147`) | Défaut A1, mais A2 possible si le réglage interne `eventbase_keyword_scoring_method` vaut `hybrid` (`src/features/eventbase/eventbase-search.js:29`) ; ce réglage n'est pas exposé dans l'UI | **Nuance** |

## 7.9 Références

**Code** : `src/features/{embedding,vector-backend,keyword-search,llm-provider,eventbase}/` (fichiers cités tout au long), `src/shared/{constants,retry,call-queue,api-keys,vector-math,text-windows,server-error-text,extraction-model,non-retryable-error}.js`, `src/index.js`, `src/sillytavern/connection-profiles.js`, `src/features/settings-panel/`, `src/features/public-api/`.
**Tests exécutés** : `tests/{bm25-scorer,hybrid-search,embedding-cache,sparse-vector-encoder,corpus-stats,embedding-usage,llm-provider-call,builtin-qdrant,query-embedding,content-vectorizer-core}.test.js` (431 tests passés, 0 échec) ; tests complémentaires cités : `query-embedding-retry`, `embedding-failure`, `builtin-embedding`.
**Docs** : `Doc/technical/hybrid-backend-comparison.md:78, 95-124, 151-153, 196`, `README.md:130-147, 331-340, 394-418, 427-470, 505-509, 938, 1204`.

## 7.10 Résumé factuel

- **Embeddings** : huit identifiants de fournisseurs, profils et route WebView/hôte selon la source ; dimension non imposée par l'application, cache LRU 256, lots et retries bornés. `transformers` fonctionne sur Standard mais échoue en 501 sur Qdrant/TauriTavern.
- **Recherche** : A1 (BM25 sur candidats), A2 (hybride client avec RRF ou pondération), A3 (Qdrant natif dense + sparse, RRF serveur, cosinus relu). Sur Standard, BM25 ne voit que les candidats ANN ; sur Qdrant, le sparse couvre la collection.
- **Re-rank** : la formule JS déterministe reste le chemin par défaut ; le re-rank natif Qdrant est opt-in et ne classe pas comme le JS.
- **Couche LLM** : fournisseurs manuels et profils, payload de profil en liste blanche, reasoning effort, JSON selon consommateur, classification d'erreurs et disjoncteur, files par connexion. Les retries d'insertion d'embeddings (4 tentatives + hedge) et les tours EventBase (3) sont deux niveaux distincts.
- **Coûts et clés** : compteurs d'embeddings sans USD, coûts LLM seulement si le fournisseur les renvoie, plafonds locaux sous Web Lock ; clés masquées côté client, copie locale du store d'extension sous TauriTavern (chiffrement non vérifié). Aucun appel réel n'a été fait dans cet audit.
- **Écarts README** : re-rank « en un seul appel » (deux appels client), hedge/file limités aux insertions, fournisseurs locaux (vLLM/Custom limités), `rrfK` non transmis seulement dans le transport intégré, `transformers` + Qdrant, HNSW non configuré.
- **Vérification** : 10 fichiers, 431 tests réussis. Les internes Qdrant, le plugin Similharity et les fournisseurs réels restent hors de portée.


---

<a id="ch-8"></a>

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


---

<a id="ch-9"></a>

# 9. Exploitation, évaluation, sécurité et interfaces

> **Périmètre de cette section.** Les surfaces et parcours utilisateur, Recall Lab (évaluation de la récupération), les diagnostics, la revue RP, le reçu mémoire, les commandes slash, l'API publique et ses événements, les outils Agent de TauriTavern, le Database Browser, l'import/export/les sauvegardes, la gestion des clés et la confidentialité, les comptes, les performances et la stratégie de tests/CI. Les algorithmes internes d'extraction, de récupération, de classement, d'embedding et de fusion sont traités aux sections 5 à 8 ; ici, on s'intéresse à leur **observabilité**, à leur **évaluation** et à leur **exploitation**.
>
> **Instantané.** Commit audité `301c129eba4b7ec2678a8035170ed4ab19150fa3` (1er janvier 2027). Les références `fichier:ligne` renvoient à ce checkout. Les tests ciblés rejoués pour cette section sont listés en 9.8 ; la suite complète de l'audit (`audit-ia/evidence/npm-test.log:8063-8068`) rapporte **411 fichiers réussis, 1 ignoré ; 7 719 tests réussis, 6 ignorés**, et la couverture (`audit-ia/evidence/npm-test-coverage.log:8022-8031`) **90,13 % de lignes, 83,62 % de branches, 93,15 % de fonctions** hors `src/vendor/`.
>
> **Statuts utilisés** (repris de la section 1) : **Confirmé** = lu dans le code et/ou couvert par un test rejoué ; **Inféré** = conclusion raisonnable tirée de plusieurs indices du code et de la documentation, sans test dédié ; **À nuancer** = le code confirme une partie seulement de la formulation ; **Écart** = la documentation ou l'interface promet ce que le code ne fait pas dans les conditions décrites ; **Non vérifié** = exige un fournisseur, un hôte TauriTavern ou une mesure que cet audit n'a pas réalisés ; **Documenté** = résultat historique rapporté par les journaux du dépôt, non rejoué ici.

## 9.1 Cartographie des surfaces et parcours utilisateur

### 9.1.1 Les surfaces visibles par l'utilisateur

| Surface | Accès | Ce qu'on y fait | Source |
|---|---|---|---|
| Panneau VectTauri, 9 pages | Menu baguette → **Menu**, ou bouton d'ouverture du panneau | Action, Core, ChatHistory, AutoSync, WorldInfo, RAG, AgentMode, StoryArc, PublicAPI (groupe Development) | `src/features/settings-panel/panel-shell-markup.js:20-31` |
| Vue Standard / Advanced, thème | Sélecteurs au pied de la barre de navigation | La vue Standard masque les éléments `.is-advanced` ; le choix est enregistré et un réglage caché reste actif. Thème sombre/clair | `src/features/settings-panel/panel-shell-markup.js:50-52`, `src/features/settings-panel/panel-shell.js:122-157`, `src/shared/gui-dna/gui-dna.css:1675-1679` |
| Page **Action** | Panneau, première page | Interrupteur général, vectorisation, sync, Database Browser, Text Cleaning, Checks (Diagnostics, Backend health, Query Tester, Recall Lab, Summarizer preview), Debug, Stored data | `src/features/settings-panel/action-page-markup.js:96-137` |
| Boîte **Diagnostics** | Action → Checks → boutons (Diagnostics, Backend health, Query Tester) | 4 pages : **Checks**, **Backend health**, **Context**, **Query Tester** | `src/features/diagnostics/diagnostics-dialog-markup.js:40-44` |
| **Database Browser** | Action → Memory → Open browser ; `/vf-browser` | 3 pages : **Collections**, **Search**, **Size Inspector** ; Chunk Visualizer par collection ; import/export | `src/features/database-browser/database-browser-markup.js:46-49`, `src/features/settings-panel/action-page.js:235` |
| **Recall Lab** | Action → Checks → **Open Recall Lab** | Banc d'évaluation de la récupération EventBase, un dialogue à la demande | `src/features/settings-panel/action-page-markup.js:99`, `src/features/settings-panel/action-page.js:245-247` |
| **Menu baguette** | À côté de la zone de saisie | **Menu**, **Last reply's lore**, **Where were we?** | `src/features/settings-panel/wand-menu-markup.js:7-26` |
| **Reçu mémoire** | Sous la dernière réponse texte | « N souvenirs utilisés » / « N memories used » ; clic → **Last retrieval** | `src/features/recap/memory-receipt.js:33-35`, `:103-124` |
| **Slash commands** | Zone de saisie, Quick Reply, STscript | `/vf-search`, `/vf-status`, `/vf-enable`, `/vf-sync`, `/vf-vectorize`, `/vf-browser` | `src/features/slash-commands/slash-commands.js:83-169` |
| **API publique** | `globalThis.VectFox` et événements `vectfox_*` | Lecture/écriture des données VectTauri par d'autres extensions | `src/features/public-api/public-api.js:291-300`, `src/features/public-api/public-api-core.js:18-35` |
| **Outils Agent TauriTavern** | Agent natif, si TauriTavern ≥ 2.4.0 et profil autorisé | `search_memory`, `where_were_we`, en lecture seule | `src/features/agent-tools/agent-tools.js:516-555` |
| **Sauvegardes locales** | ChatHistory → **Back up now**, **Local backups** | Copie locale d'une collection EventBase, téléchargement JSON | `src/features/settings-panel/rp-options.js:36-37`, `:57-83` |
| **Try-it preset** | Core, carte en haut de page | Active un ensemble de commutateurs de mémoire et l'auto-sync du chat ; aperçu et annulation | `src/features/settings-panel/try-it-preset-core.js:1-38` ; `src/features/settings-panel/try-it-preset-card.js` ; `README.md:194` |
| **Vectorize Content** | Action → **Vectorize content** ; `/vf-vectorize` | Dialogue de lecture/ relecture, reprise, estimation, nouvelle collection | `src/features/eventbase/content-vectorizer.js` ; `src/features/eventbase/content-vectorizer-markup.js` ; `README.md:903-945` |
| **Cartes ChatHistory** | ChatHistory / Core | Story State, Core Facts, Last retrieval, Preview memory, Compress older StoryArc events | `src/features/settings-panel/chathistory-page-markup.js:112-153` ; `src/index.js:336-337`, `:536-541` |

**Interrupteur général.** Off empêche tout bloc VectTauri d'atteindre le prompt et met l'auto-sync en pause, mais les outils explicites (vectorisation manuelle, Database Browser, tests à la demande, panneau) restent utilisables (`src/shared/feature-gate.js:1-18`). `feature-gate.js` est la source unique de vérité ; tout code automatique doit passer par `isVectFoxEnabled()`.

### 9.1.2 Parcours types

```mermaid
flowchart LR
  U[Utilisateur] --> P[Panneau VectTauri]
  U --> W[Menu baguette]
  U --> S[/vf-* /]
  U --> R[Reçu N souvenirs utilisés]
  P --> A[Action / Checks]
  A --> QT[Query Tester]
  A --> RL[Recall Lab]
  A --> DG[Diagnostics]
  A --> DB[Database Browser]
  A --> SV[Sauvegardes / export]
  P --> CH[ChatHistory / Core / AutoSync / WorldInfo]
  P --> PA[PublicAPI]
  X[Autres extensions] --> API[VectFox API + events]
  AG[Agent TauriTavern] --> AT[search_memory / where_were_we]
```

- **Régler la mémoire** : réponse réelle → **Last retrieval** → Diagnostics → Context → Recall Lab pour un A/B ; la réponse coûte extraction + recherche, Query Tester/Recall Lab n'écrivent rien mais envoient l'embedding de requête (`README.md:241`, `:325-326` ; `src/features/diagnostics/query-tester.js:30-36`).
- **Auditer / nettoyer / sauvegarder** : Diagnostics → Checks (Production tests seulement si nécessaire) ; Database Browser (éditer, supprimer, **Source**) ; ChatHistory → Back up now → Local backups → Download JSON → Import (`src/features/database-browser/chunk-visualizer.js:482-543` ; `src/features/settings-panel/rp-options.js:57-83`).
- **Étendre** : page PublicAPI, API `VectFox`, outils Agent ; les écritures d'extensions demandent l'accord de l'utilisateur (`src/features/public-api/public-api-questions-core.js:21-25`, `:51-65`).

### 9.1.3 Ordre de démarrage des briques d'observabilité

1. **Objet public publié avant l'initialisation** : `publishPublicApi()` est appelé à l'évaluation de `src/index.js` (`src/index.js:619`) et pose `globalThis.VectFox` (`src/features/public-api/public-api.js:291-300`). L'objet existe donc avant d'être prêt ; `isReady()` reste faux et les appels répondent `not-ready` tant que `announcePublicApiReady()` n'a pas tourné (`src/features/public-api/public-api.js:309-318`).
2. **Montage de l'interface** : panneau (`src/index.js:923`), menu baguette (`:931`), Database Browser (`:940`), reçu mémoire (`:959`), slash commands (`:962`).
3. **Fin d'initialisation** : `announce-public-api-ready` (`src/index.js:1035-1037`) puis, en dernier et sans être attendu, l'enregistrement des outils Agent (`src/index.js:1042-1045`).
4. **Diagnostics et Recall Lab à la demande** : le runner et ses contrôles ne sont importés qu'au premier clic sur **Run checks** (`src/features/diagnostics/diagnostics-dialog.js:225-227`), pour qu'un contrôle cassé n'empêche pas VectTauri de démarrer (`src/features/diagnostics/index.js:1-5`) ; Recall Lab n'apparaît dans aucune étape d'initialisation, son ouverture est un clic (`src/features/settings-panel/action-page.js:245-247`) et son adaptateur EventBase est importé dynamiquement (`src/features/recall-lab/recall-lab-ui.js:87-90`).

### 9.1.4 Try-it preset, Preview memory et compression StoryArc

- **Try-it preset** (page Core). La carte applique une **liste blanche de dix réglages de mémoire** : `should_search_eventbase_on_reply`, Summarizer Injection, Ghosting, fenêtre d'auto-sync à 1 tour, `eventbase_auto_sync_new_chats`, StoryArc, LoreBase, Entity-Lore, entrée pour la persona et `write_at_events` à 3 (`TRY_IT_PRESET`, `src/features/settings-panel/try-it-preset-core.js:15-38`). Elle ne touche **ni au backend, ni aux fournisseurs, ni aux clés, ni aux modèles** ; un interrupteur dont le modèle ne peut pas tourner est laissé à sa valeur (`tryItPresetSwitches`, lignes 64-70). La carte montre les changements, ce qui manque encore, et propose **Undo the preset** jusqu'au rechargement. Elle allume l'auto-sync de la collection du chat ouvert ; un chat sans collection n'est pas vectorisé : le dialogue invite à le faire ou à démarrer un nouveau chat, où `Auto-sync new chats` créera la collection au premier message (`README.md:194` ; `src/features/settings-panel/try-it-preset-card.js:6-25, 278-281`). Elle ne remplace pas les profils de mémoire ni ne change le modèle d'extraction.
- **Preview memory before replies** (`eventbase_preview_memory`, désactivé par défaut). Après la recherche et la préparation des blocs, la génération est suspendue et une fenêtre affiche les textes **préparés** : EventBase, récapitulatif, Core Facts, Story State, LoreBase et citations exactes (`src/shared/memory-preview.js:1-21` ; `src/index.js:599-612`). Les appels de recherche et de lore ont **déjà eu lieu** et peuvent être facturés ; la fenêtre ne montre qu'un instantané, car l'hôte peut encore réassembler le prompt lors du scan World Info (`README.md:578`).
- **Compress older StoryArc events** (`eventbase_arc_compression`, désactivé par défaut). Lors de l'injection StoryArc, les détails de lieu et de date sont retirés au-delà de 100 messages, la cause au-delà de 500, sauf pour les recherches de cause ou de chaîne (`why`, `chain`). Les événements d'importance ≥ 8, ceux porteurs d'un fil, d'un public enregistré ou de fenêtres invérifiables gardent leurs détails ; les résumés, résultats et positions restent. Aucun événement stocké n'est réécrit (`src/shared/eventbase-injection-core.js:587-633` ; `src/features/eventbase/eventbase-memory-block.js:190-195` ; `README.md:579`).

## 9.2 Recall Lab — banc d'évaluation de la récupération

### 9.2.1 Ce que c'est, et ce que ce n'est pas

| Recall Lab **est** | Recall Lab **n'est pas** |
|---|---|
| Un **outil d'évaluation** livré dans l'extension, ouvert à la demande depuis Action → Checks | Une fonctionnalité du chemin de production : il n'est jamais appelé lors d'une réponse, d'une écriture ou d'un auto-sync |
| Un banc de questions étiquetées qui note la **vraie récupération EventBase** en dry-run | Un **juge LLM** : toutes les métriques sont calculées à partir des étiquettes et des IDs injectés ; aucun modèle ne note les réponses |
| Un moyen de comparer **deux profils de réglages** (A/B) ou **deux extractions** d'un même chat | Une évaluation de l'extraction, de la génération, de la voix ou de la qualité narrative : aucun appel d'extraction n'est fait, rien n'est envoyé au modèle de réponse |
| Un rapport JSON exportable, traçable (datasetHash, settingsHash, environnement) | Une mesure du prompt complet : seul le **bloc EventBase** en dry-run est mesuré ; LoreBase, Summarizer, Core Facts, Story State et StoryArc sont hors mesure ; ni profil de mémoire, ni budget de scène/profil, ni bonus de paire, ni finalize partagé ne sont appliqués |
| Une lecture sans écriture : aucune écriture EventBase/Qdrant, aucun événement injecté | Un stockage de résultats : le dataset et le rapport ne sont pas sauvegardés par l'outil ; il faut les exporter soi-même |

Sources : `src/features/recall-lab/index.js:1-5` ; `src/features/recall-lab/recall-lab-runner.js:17-20` et `:45-54` ; `src/features/recall-lab/recall-lab-eventbase.js:8-18` ; `src/features/recall-lab/recall-lab-ui.js:9-11` ; `Doc/features/recall-lab.md:21-43`, `:231-240`.

### 9.2.2 Entrée, dialogue et validation

- **Emplacement** : Action → Checks → carte Recall Lab → **Open Recall Lab** (`src/features/settings-panel/action-page-markup.js:99`).
- **Contenu du dialogue** : boîte Dataset JSON (coller, **Load JSON file** limité à **2 Mio**, **Load example**), boîte Overrides B optionnelle, sélecteur **Profile B collection** (par défaut « Same as profile A »), boutons **Run** et **Export report**, zone de rapport (`src/features/recall-lab/recall-lab-ui.js:25` ; `src/features/recall-lab/recall-lab-markup.js:61-118`).
- **Validation avant tout appel** : le dataset et les overrides sont validés ; un dataset invalide affiche **toutes** les erreurs et rien n'est lancé (`src/features/recall-lab/recall-lab-ui.js:160-173`). Un dataset doit être un objet JSON, version 1 ou 2, avec 1 à 500 questions, K entier de 1 à 50 (défaut 10), 20 IDs maximum par question ; les clés inconnues sont refusées (`src/features/recall-lab/recall-lab-core.js:27-49`, `:293-352`).
- **Overrides de B** : objet JSON fusionné en profondeur sur une copie des réglages ; les clés `__proto__`, `constructor` et `prototype` sont refusées, les cycles aussi (`src/shared/lab-report.js:14`, `:68-96`, `:106-124`, `:141-148`). **Nuance** : aucune liste blanche de noms de réglages n'est appliquée, donc une faute de frappe dans un override est acceptée puis ignorée par le code — le snapshot du rapport la montre, mais le run ne signale pas l'erreur.
- **Prérequis d'exécution** : un chat ouvert, une collection EventBase en usage et non en pause ; sinon le préflight nomme le problème et s'arrête (`src/features/recall-lab/recall-lab-eventbase.js:84-100`). Fermer le dialogue annule un run en cours (`src/features/recall-lab/recall-lab-ui.js:234-241`).

### 9.2.3 Format du dataset et fichiers de la racine

| Champ | Règle | Source |
|---|---|---|
| `version` | 1 ou 2 ; v2 ajoute les groupes de faits et `matching` | `src/features/recall-lab/recall-lab-core.js:27-29` |
| `k` | Entier 1–50 ; défaut 10 | `:37-38`, `:365-372` |
| `questions[].expectedEventIds` | 1–20 IDs ; en v2, un élément peut être une liste « l'un des ID suffit » | `:40`, `:121-159` |
| `forbiddenEventIds`, `staleEventIds` | 0–20 IDs ; interdits entre eux et avec les attendus | `:40`, `:270-282` |
| `scenario` | Documentation : chaîne ou objet avec ≤ 1 000 événements ; non noté par le runner | `:44`, `:187-241` |
| `matching` | v2 uniquement : `summaryThreshold` (0, 0–1], `sameType` booléen ; défaut 0,5/true | `:29`, `:162-178` |
| `query`, `type`, `note`, `id` | ≤ 4 000, 60, 2 000 et 120 caractères | `:41-43`, `:246-269` |

**Les cinq fichiers `recall-lab-*.json` à la racine sont des jeux de données, pas des rapports de run.** Ils sont tous en version 1, `k = 10`, sans scénario ni `matching`, et sans aucun label `stale` (donc la fausse supersession n'y est pas mesurée) ; je les ai recomptés par script (question, attendus, interdits occurrences/distincts) :

| Fichier | Questions | Attendus (occurrences / distincts) | Interdits (occurrences / distincts) | Stale | Collection / rôle | Source |
|---|---:|---:|---:|---:|---|---|
| `recall-lab-sam-ashina.json` | 42 | 54 / 49 | **120 / 75** | 0 | export de 166 événements (18/12), pilote | `recall-lab-sam-ashina.json:4` |
| `recall-lab-sam-ashina-v2.json` | 38 | 47 / 46 | 75 / 52 | 0 | 89 événements (19/12), banc initial | `recall-lab-sam-ashina-v2.json:4` |
| `recall-lab-sam-ashina-v3.json` | 38 | 41 / 41 | 19 / 18 | 0 | banc de développement, révisé | `recall-lab-sam-ashina-v3.json:4` |
| `recall-lab-sam-ashina-v4-validation.json` | 24 | 25 / 25 | 48 / 37 | 0 | jeu tenu à l'écart | `recall-lab-sam-ashina-v4-validation.json:4` |
| `recall-lab-sam-ashina-v5-validation.json` | 12 | 13 / 12 | 24 / 21 | 0 | jeu de confirmation | `recall-lab-sam-ashina-v5-validation.json:4` |

Le journal des runs annonce pour le pilote « 54 attendus, **75 interdits** » (`Doc/formation/recall-lab-runs-2026-12-20.md:23`) alors que le fichier en contient 120 (75 distincts), et que les quatre autres lignes du tableau comptent bien les occurrences (`:24-27`). C'est une **incohérence de comptage documentaire** (le pilote semble compter les distincts), sans effet sur le code : Recall Lab compte les étiquettes par question, donc les répétitions d'un même interdit d'une question à l'autre pèsent dans le taux micro de contamination (`src/features/recall-lab/recall-lab-core.js:468-500`).

### 9.2.4 Ce que le run exécute exactement

```mermaid
flowchart TD
  D[Dataset JSON] --> V{validateDataset}
  O[Overrides B] --> VO{validateOverrides}
  V -- erreurs --> E[Erreurs affichées, aucun appel]
  VO -- erreurs --> E
  V -- ok --> P[preflight : chat ouvert + collection EventBase en usage non en pause]
  P --> F[Forcer Agent Mode et Story Arc OFF, copie des réglages]
  F --> Q[Pour chaque question × profil A/B]
  Q --> A[Adaptateur : previewEventBaseRetrieval en dry-run, inspecteur ON, réutilisation OFF]
  A --> T[IDs injectés, résolus, octets, trace compacte]
  T --> S[Scoring exact par IDs ou par empreinte]
  S --> C[Causes des manqués depuis la trace]
  C --> M[Agrégats macro/micro]
  M --> CMP[compareRuns B − A]
  CMP --> R[Rapport JSON + Export]
```

1. **Modes forcés off** : `agentic_retrieval_enabled` et `story_arc_mode_enabled` sont mis à `false` dans les deux profils ; une tentative d'override pour les rallumer est ignorée avec un avertissement (`src/features/recall-lab/recall-lab-runner.js:45`, `:127-135`). Le périmètre déclaré du run est EventBase seul, sans extraction, sans budget partagé finalisé (`:47-54`).
2. **Copie des réglages** : le run ne mute ni les réglages ni le dataset ; B est la fusion profondément copiée des réglages effectifs et des overrides (`:173-180` ; `src/shared/lab-report.js:141-148`).
3. **Adaptateur réel** : chargé à la demande, il appelle `previewEventBaseRetrieval` — la même recherche que la réponse, en dry-run (`src/features/recall-lab/recall-lab-eventbase.js:8-18`). Sur sa propre copie des réglages, il force l'inspecteur (`eventbase_inspector_enabled: true`) et coupe la réutilisation de la recherche précédente (`eventbase_reuse_search_on_swipe: false`) pour que chaque question laisse sa trace (`:114-127`). Il ne fait aucune écriture et aucune extraction (le runner force déjà les modes off).
4. **Lecture seule, mais embeddings réels** : la requête de chaque question peut être envoyée au fournisseur d'embeddings configuré (une par question et par profil, éventuellement servie par le cache) ; le warning figure dans le rapport et le dialogue (`src/features/recall-lab/recall-lab-runner.js:172` ; `src/features/recall-lab/recall-lab-markup.js:107`).
5. **Sérialisation** : les questions tournent l'une après l'autre, A puis B pour chacune ; une erreur d'adaptateur ou un `failureMessage` ne fait échouer que la question (elle compte dans `failedQuestions`) (`src/features/recall-lab/recall-lab-runner.js:226-252`). Le signal d'annulation est respecté.
6. **Mode exact par défaut** : les IDs injectés (dans l'ordre du classement, l'`event_id` ou à défaut le hash) sont comparés aux IDs étiquetés, après `trim()` (`src/features/recall-lab/recall-lab-core.js:405-459`). Chaque fait attendu (un ID, ou un groupe v2) compte une fois ; un ID interdit ou périmé injecté n'importe où dans le bloc est compté (`:428-456`).
7. **Mode deux collections** : voir 9.2.7.
8. **Trace et causes** : la trace est réduite à des clés, statuts, rangs et notes courtes (jamais les résumés ni les textes), puis lue pour expliquer chaque attendu manqué (`src/features/recall-lab/recall-lab-runner.js:79-96` ; `src/features/recall-lab/recall-lab-causes-core.js:103-145`).

### 9.2.5 Métriques

Toutes les métriques par question regardent les K premiers événements injectés (K = option, sinon `k` du dataset, sinon 10), sauf mention contraire. Le code est la référence (`src/features/recall-lab/recall-lab-core.js:405-501`) ; la documentation détaillée est cohérente (`Doc/features/recall-lab.md:102-121`).

| Métrique | Définition | Agrégation |
|---|---|---|
| `recallAtK` | Faits attendus trouvés parmi les K premiers / faits attendus | Moyenne macro des ratios |
| `recallAll` | Faits attendus trouvés n'importe où dans le bloc / faits attendus | Moyenne macro |
| `microRecallAtK` | Somme des faits trouvés à K / somme des faits attendus | Micro |
| `completeRecallAtK` | Nombre de questions dont tous les attendus sont dans les K premiers | Compte |
| `mrr` | 1 / rang du premier attendu dans les K premiers, sinon 0 | Moyenne macro |
| `ndcgAtK` | nDCG binaire à K ; l'idéal utilise jusqu'à K faits attendus ; un ID dupliqué ne compte qu'une fois | Moyenne macro |
| `contaminationCount` / `contaminationRate` | IDs interdits injectés dans le bloc ; taux par question, et taux micro = total / tous les interdits étiquetés | Macro et micro |
| `falseSupersession*` | IDs `stale` injectés **non résolus** ; un périmé injecté avec son remplaçant (ou son résumé) est compté « résolu » et exclu du taux | Macro et micro |
| `injectedCount`, `injectedBytes` | Nombre d'événements et taille UTF-8 du bloc dry-run EventBase (`injectionText`) | Totaux et moyennes |
| `failedQuestions` | Questions avec `error` ou `failureMessage` | Compte |
| `duplicateInjectedCount`, `missedExpectedIds`, `retrievalTrace`, `missCauses` | Diagnostic par question | Par question |

Deux points d'interprétation : (a) la contamination est comptée **dans tout le bloc**, pas seulement dans les K premiers, alors que le rappel de tête est compté à K (`:428-455` ; `Doc/features/recall-lab.md:110-116`) ; (b) les agrégats de rappel sont des moyennes de ratios par question, tandis que contamination et supersession sont micro-agrégées sur les étiquettes (`:468-500`), ce qui donne plus de poids aux questions qui portent beaucoup d'interdits.

### 9.2.6 Pourquoi un souvenir attendu manque

Chaque attendu manqué reçoit une cause, lue dans la trace compacte de la question (`src/features/recall-lab/recall-lab-causes-core.js:1-19`, `:23-31`) :

| Cause | Origine | Quand |
|---|---|---|
| `deduped`, `below_top_k`, `below_min_importance`, `filtered_other`, `already_core_fact`, `ceded_to_variety`, `ceded_to_recall`, `trimmed_by_budget`, `replaced_by_story_arc`, `injected` | Statut d'une ligne de trace pour la clé de l'événement | L'événement est passé par la recherche et a été écarté à cette étape |
| `not_retrieved` | Aucune ligne pour la clé, mais une trace existe | L'événement n'est pas parmi les candidats retenus (seuil, pool ANN, isolation de branche, liste tronquée), ou absent de la collection en mode exact |
| `unknown` | Aucune trace exploitable | Inspecteur coupé, recherche réutilisée ou échec |
| `not-stored` / `stored-not-found` | Mode deux collections par empreinte | Le fait n'est pas dans la collection du profil / il y est mais la recherche ne l'a pas ramené |

La trace est plafonnée à 60 candidats, les notes à 200 caractères, et ne contient pas de résumé ni de texte (`src/shared/retrieval-trace.js:25-31` ; `src/features/recall-lab/recall-lab-causes-core.js:103-128`). L'agrégat expose `missReasons` (comptage par cause) ; le dialogue affiche « Why memories were missed » et, dans le tableau, `Missed ID (cause)` (`src/features/recall-lab/recall-lab-markup.js:160-167`). **Limite** : un « not_retrieved » ne distingue pas, en mode exact, « jamais extrait » de « seuil trop haut » ; c'est justement ce que le mode deux collections cherche à trancher (voir 9.2.7).

### 9.2.7 Comparaison A/B et comparaison de deux extractions

- **A/B par overrides** : chaque question tourne en A (réglages courants) et en B (réglages fusionnés avec les overrides), les deux profils forcés off pour Agent Mode/StoryArc. Le rapport conserve les deux passages et ajoute des **deltas B − A** pour 13 métriques, des deltas par question et un verdict `better` / `worse` / `same` par question, avec l'ordre de priorité : rappel@K, couverture, MRR, nDCG, puis moins de contamination, moins de fausse supersession, moins d'octets (`src/features/recall-lab/recall-lab-core.js:51-57`, `:535-563`, `:574-601`).
- **Deux extractions** : si **Profile B collection** désigne une autre collection EventBase que celle du chat, A et B lisent chacun **leur seule collection** (sans les autres collections verrouillées ni les archives) ; les ID différant d'une extraction à l'autre, les événements sont reconnus par **empreinte** (mêmes messages sources par hachage, sinon chevauchement de fenêtres ; même `event_type` sauf `sameType: false` ; recouvrement de Dice des mots de 3+ caractères des résumés ≥ `summaryThreshold`, défaut 0,5) (`src/features/recall-lab/recall-lab-match-core.js:1-27`, `:95-150`).
- **Garde-fous** : les attendus/interdits/périmés sont lus dans la collection A ; un label absent de A arrête le run ; la collection B doit provenir du même chat (part des événements à hachages présents dans le chat ≥ **90 %**, sinon arrêt ; entre 90 et 100 %, avertissement) ; une collection modifiée pendant sa lecture arrête le run ; une liste incomplète ou répétée arrête le run (`src/features/recall-lab/recall-lab-runner.js:101-124` ; `src/features/recall-lab/recall-lab-eventbase.js:192-226`).
- **Sortie** : chaque profil expose sa collection, son nombre d'événements et le mode de matching ; A affiche aussi le rappel par IDs exacts et le nombre de faits trouvés par un événement non labellisé ; B expose `notStored`, `storedNotFound`, `nearMisses` (écart ≤ 0,15 sous le seuil, même type, sur les mêmes messages), et les causes des manqués stockés (`src/features/recall-lab/recall-lab-match-core.js:228-255`, `:371-382` ; `src/features/recall-lab/recall-lab-markup.js:145-152`).
- **Limite de méthode** : aucun test de significativité ; « better » signifie « meilleur sur ces questions », pas « meilleur en général » (`Doc/features/recall-lab.md:149`, `:240`).

### 9.2.8 Le rapport produit et la traçabilité des résultats

Le rapport est un JSON de `tool: 'vectfox-recall-lab'`, `version: 2`, daté, avec : dataset (version, nom, description, nombre de questions, K), `datasetHash` (SHA-256 du JSON canonique validé), `k`, `chatId`, `collectionId`/`collectionName`, `environment` (version de l'extension, backend, fournisseur/modèle/profil d'embedding), `profiles.A` et `profiles.B` (nom, overrides, `settings` et `settingsHash`, agrégats, collection et matching), `sameChat`, `comparison`, `scope`, `warnings`, `forcedOffSettings`, `perQuery` (A, B) (`src/features/recall-lab/recall-lab-runner.js:312-345`).

- **Snapshot** : les seuls objets/listes conservés sont `cleaning` et `debug_domain` ; `superadmin` est omis ; toute clé dont le nom ressemble à un secret (`api_key`, `secret`, `token`, `password`, `authorization`) devient `[redacted]`, et les URL sont expurgées de leurs identifiants et valeurs de requête (`src/shared/lab-report.js:151-176`, `:183-199`). `settingsHash` identifie ce snapshot *expurgé*, pas les réglages vivants, et le commit de code n'est pas embarqué.
- **Ce qui reste dans le rapport** : les prompts, les URL de fournisseurs (hôte et chemin), les budgets, les noms de chat/collection, les questions et notes, les overrides B, et — en mode deux collections — les résumés des événements manqués et de leur plus proche voisin (`src/shared/lab-report.js:154-176` ; `Doc/features/recall-lab.md:149-162` ; `README.md:374`). Un rapport se relit avant partage.
- **Fichier** : `Export report` télécharge `vectfox-recall-lab-<slug-du-nom>-<horodatage UTC>.json` (`src/features/recall-lab/recall-lab-ui.js:217` ; `src/shared/lab-report.js:294-300`). Recall Lab ne sauvegarde ni le dataset ni le rapport (`Doc/features/recall-lab.md:94`).

**Résultats historiques** — ils sont **documentés**, pas rejoués ici (les fournisseurs et Qdrant ne sont pas accessibles pendant l'audit) :

| Élément | Constat rapporté | Source |
|---|---|---|
| 14 runs réels (19–20/12/2026) | 13 sur la collection de 89 événements, 1 pilote sur 166 ; `qwen/qwen3-embedding-8b` ; aucun réglage ne gagne sur les trois jeux ; la baseline A varie d'un run à l'autre faute de snapshot dans les 14 rapports | `README.md:352`, `:1194` ; `Doc/formation/recall-lab-runs-2026-12-20.md:11-16`, `:56-66`, `:96-109` |
| Protocole contrôlé (20/12/2026) | 20 configurations × 3 jeux, harnais headless appelant la vraie `retrieveEvents()` contre Qdrant ; meilleur réglage cohérent = natif + poids 0,05/0,05 + gap 10 + variété 0,15 ; `gap 2` = rappel maximal (1,000 sur v3/v5) mais 24 contaminations sur v4 ; dédup 0,92 non démontrée | `README.md:354` ; `Doc/formation/recall-lab-protocol-2026-12-20.md:3`, `:7`, `:50-60`, `:76-100` |
| Preuves brutes | résultats du protocole : `Doc/formation/recall-lab-protocol-results-2026-12-20.json` ; extraction, génération, RP long, etc. sous `Doc/formation/*-results-2026-12-20.json` | `Doc/formation/recall-lab-protocol-results-2026-12-20.json:754-767` |

**Limites de preuve** : (a) les 14 rapports analysés par le journal des runs sont des pièces jointes de session, **absents du dépôt** (`Doc/formation/recall-lab-runs-2026-12-20.md:7`) ; (b) le harnais du protocole contrôlé était un « test Vitest temporaire (non commité) » (`Doc/formation/recall-lab-protocol-2026-12-20.md:16` ; le JSON de méthode le confirme, `Doc/formation/recall-lab-protocol-results-2026-12-20.json:760`) : les résultats sont fournis mais **non reproductibles par une commande du dépôt** ; (c) les évaluations d'extraction et de génération documentées sont des micro-tests séparés, exécutés avec des harnais temporaires (`Doc/formation/recall-lab-extraction-results-2026-12-20.json:3-11`) ; (d) le micro-test de génération utilise un **juge LLM** (`openai/gpt-6-luna`, puis Gemma pour une question bloquée), avec seulement 2 questions abouties et un juge qui ne voit que les faits attendus, pas tous les souvenirs injectés (`Doc/formation/recall-lab-generation-results-2026-12-20.json:296-308` ; `Doc/formation/recall-lab-generation-2026-12-20.md:26-31`, `:53`, `:65`). Ce juge n'est **pas** un composant de Recall Lab.

### 9.2.9 Limites propres à Recall Lab

- **Mesure partielle** : bloc EventBase seul, framing/RAG/XML compris mais budget partagé non finalisé ; Agent Mode, StoryArc, LoreBase, Summarizer, Core Facts et Story State ne sont pas mesurés (`src/features/recall-lab/recall-lab-runner.js:47-54` ; `README.md:1194`).
- **Extraction et génération non mesurées** : pas d'appel d'extraction, pas de génération, pas de juge ; les questions disent ce qui *devrait* être retrouvé, pas ce que le modèle *répond*.
- **Petits échantillons et une seule collection** : 12 à 38 questions utiles par jeu, un chat, un modèle d'embedding, une collection de 89 événements ; les écarts de 0,04–0,08 sont des signaux, pas des preuves statistiques (`Doc/formation/recall-lab-runs-2026-12-20.md:102-112`).
- **Aucun label `stale` dans les cinq jeux de la racine** : `falseSupersession` et `resolvedStaleInjectedIds` valent 0 partout ; le lien `updates` n'est pas évalué par ces jeux.
- **Étiquettes et traçabilité** : le pilote le dit lui-même, « ces étiquettes sont une proposition, pas une vérité externe » (`recall-lab-sam-ashina.json:4`) ; pas de commit dans le rapport, pas de persistance ; la baseline A n'étant pas constante dans les 14 rapports, toute comparaison doit rester dans un même run A/B (`Doc/formation/recall-lab-runs-2026-12-20.md:96-97`).
- **Overrides non typés** : une clé inconnue est silencieusement acceptée (voir 9.2.2).

### 9.2.10 Recall Lab et banc LoreBase : deux évaluations distinctes

| Dispositif | Ce qui est mesuré | Juge LLM | Limites principales | Où / source |
|---|---|---|---|---|
| **Recall Lab** | Récupération d'événements EventBase : recall@K, couverture, MRR, nDCG, contamination, fausse supersession, causes ; A/B | **Non** | Bloc EventBase seul, modes forcés off, pas d'extraction/génération, jeux petits, pas de test de significativité | Action → Checks → Recall Lab ; 9.2 ; `src/features/recall-lab/recall-lab-core.js:405-500` |
| **Banc LoreBase** | Sélection de lore par scène : rappel, précision, F2 ; A/B par overrides, Tune | **Oui**, pour proposer les labels que l'utilisateur vérifie | Scènes du chat ouvert (20 par défaut, 50 max) ; labels à vérifier ; Tune refusé sur Accurate and Fast [Jev] ; aucun écrit | WorldInfo → LoreBase tester (`src/features/settings-panel/worldinfo-page-markup.js:194`, `:343`) ; section 8 ; `src/features/lorebase/lorebase-bench-core.js:1-9`, `:15-16`, `:269-313`, `:339-397` ; `src/features/lorebase/lorebase-bench-judge-core.js:1-6` ; `src/features/lorebase/lorebase-bench-runner.js:1-8` ; `src/features/lorebase/lorebase-bench-tune-core.js:15-16` |

Le banc LoreBase est détaillé au §8.4.8 et au §8.12 de la section 08 : il calcule localement recall, precision et F2 = 5PR/(4P+R), et ne modifie ni clés, ni vecteurs, ni réglages.

## 9.3 Diagnostics, observabilité et revue

### 9.3.1 Checks : ce qui est réellement testé

`runDiagnostics(settings, includeProductionTests)` enchaîne les catégories dans cet ordre : **Infrastructure**, **Configuration**, **Visualizer**, **Production** (si demandée), puis un balayage final ; il calcule `overall` (`issues` si un échec, `warnings` si un avertissement, sinon `healthy`) (`src/features/diagnostics/diagnostics-runner.js:85-160`).

| Catégorie | Contrôles (noms de code) | Nature / coût | Source |
|---|---|---|---|
| Infrastructure | ST Vectra (Standard), ST Vector Endpoints, Built-in Transport, Transport Endpoints, Probe Collection Removal, Qdrant (Production), Embedding Provider, WASM Memory, API Key, API URL, Provider Connectivity | Requêtes réelles aux routes de l'hôte et de Qdrant ; création/lecture/suppression d'une collection sonde `VectFox_diag` ; l'API Key vérifie la présence, pas la validité ; « Provider Connectivity » ne fait qu'un contrôle statique du nom de fournisseur | `src/features/diagnostics/infrastructure-checks.js:38-98`, `:128-143`, `:290-420`, `:479-583` |
| Configuration | Query Depth, Collection Registry, Prompt Context, Vector Storage chat search, PNG Export Capability | Contrôles locaux, sans modèle ; signale par exemple que la recherche Vector Storage de SillyTavern peut injecter les mêmes vieux messages | `src/features/diagnostics/configuration-checks.js:18-145` |
| Visualizer (rapide) | Visualizer Settings, Hash Generation | Sans appel externe | `src/features/diagnostics/visualizer-tests.js:54-131`, `:462-470` |
| Visualizer (lent, si Production tests) | Vector Insert, Vector Delete, Re-Vectorization, Backend Responsiveness | Vrais embeddings/écritures dans `vf_test_visualizer_*`, avec nettoyage en `finally` ; mesure séparément l'embedding et la base | `src/features/diagnostics/visualizer-tests.js:141-350`, `:404-477` |
| Production (si case cochée) | `[PROD] Embedding Generation`, `[PROD] Vector Storage`, `[PROD] Plugin Embedding Gen`, `[PROD] RRF Fusion Algorithm`, `[PROD] Weighted Combination` | Appels et collections réels `vf_test_storage_*` / `vf_test_embed_*` ; RRF et combinaison pondérée sont des tests d'algorithme sur données simulées | `src/features/diagnostics/production-tests.js:152-215`, `:222-285`, `:291-387`, `:393-470`, `:481-563` |
| Console | Erreurs/avertissements console capturés pendant le run | Erreur → échec, avertissement → warning ; le texte est expurgé avant stockage et impression | `src/features/diagnostics/diagnostics-dialog-core.js:44-84` ; `src/features/diagnostics/diagnostics-dialog.js:177-200` |

**Sûreté du nettoyage.** Avant tout contrôle, le runner photographie les collections `vf_test_*`/`VectFox_diag*` préexistantes ; il ne supprime que celles qu'il a créées ; la sonde est retirée, puis un balayage final supprime ce qui resterait (`src/features/diagnostics/production-tests.js:42-108` ; `src/features/diagnostics/infrastructure-checks.js:253-286` ; `src/features/diagnostics/diagnostics-runner.js:63`, `:158-163`). Le README avertit néanmoins qu'une collection peut rester si le nettoyage échoue (`README.md:329`).

**Rapport copié.** **Copy report** produit un texte avec versions, réglages choisis, comptes, catégories et erreurs console ; les messages sont repassés par `redactKeyMaterial`, les URL des réglages par `redactUrl` ; les contrôles qui construisent une URL l'expurgent eux-mêmes (`src/features/diagnostics/diagnostics-dialog-core.js:102-140` ; `src/features/diagnostics/diagnostics-dialog.js:252-296`). Les réglages imprimés se limitent à backend, fournisseur/modèle/profil, URL, Qdrant, Query depth et seuil EventBase ; aucune clé n'y est imprimée. **Limite** : « Checks » vérifie la configuration de façon large mais pas exhaustive, et « Provider Connectivity » n'est pas un test réseau ; pour tester une connexion réelle, il faut le bouton **Test connection** de la page concernée (message fixe, jamais le chat : `src/features/llm-provider/connection-test.js:5-8`).

### 9.3.2 Backend health, compteurs et cache

La page **Backend health** sonde le backend courant puis affiche les compteurs depuis le chargement (requêtes, insertions, suppressions, erreurs, latences, contrôles de santé, dernière erreur), avec les totaux et un rafraîchissement toutes les **5 s** tant qu'elle est ouverte (`src/features/diagnostics/backend-health.js:35-110` ; `src/features/diagnostics/diagnostics-dialog.js:47`, `:342-361`). La pastille de la page Action est alimentée par la même sonde (`refreshHealthPill`, `src/features/diagnostics/backend-health.js:98-110`). S'y ajoutent :

- **Embedding calls & cache** : requêtes fournisseur, textes, échecs, durées, tokens rapportés (jamais estimés), appels avec/sans rapport, détail par source ; cache exact LRU de session (256 entrées), hits, partages en vol, misses, contournements sans empreinte, évictions, entrées en vol ; bouton **Reset counters** (`src/features/diagnostics/diagnostics-dialog-markup.js:206-274` ; `src/features/vector-backend/embedding-cache.js:37-38`, `:116-137`). Note affichée : « Host-side embeddings excluded; tokens only from provider usage; no tariff or USD. » (`src/features/diagnostics/diagnostics-dialog-markup.js:240`).
- **Model usage** : appels LLM de VectTauri par fonctionnalité et par modèle, 100 derniers appels, durée et résultat ; compteurs de session, réinitialisables ; le coût n'est affiché que si le fournisseur le communique (`src/features/diagnostics/diagnostics-dialog-markup.js:298-324` ; `README.md:928`).
- **EventBase coverage** : messages lus / total, fenêtres en échec, messages qui n'ont produit aucune mémoire, reprise des fenêtres échouées ; sans appel modèle (`src/features/diagnostics/diagnostics-dialog-markup.js:141-199` ; `src/features/diagnostics/diagnostics-dialog.js:315-337`).
- **Limites confirmées** : compteurs non persistés, embeddings hors coût USD, appels d'embedding côté hôte exclus, dédoublonnage TauriTavern non validé sur hôte réel (`README.md:340`).

### 9.3.3 Query Tester

- Appelle la **vraie recherche EventBase en dry-run** avec les réglages courants et les collections verrouillées, Agent Mode et StoryArc compris ; affiche le bloc qui serait injecté, la règle StoryArc le cas échéant, ou la raison de l'absence de résultat ; affiche aussi les devis exacts et les scores de similarité quand « Quote exact words » est actif ; rien n'atteint le chat ni le prompt (`src/features/diagnostics/query-tester.js:1-36` ; `src/features/diagnostics/diagnostics-dialog-core.js:160-185` ; `src/features/diagnostics/diagnostics-dialog.js:370-397`). Aucune écriture EventBase.
- **Coût réel** : comme la documentation technique le dit, « c'est la vraie recherche, donc elle fait les mêmes appels modèle qu'une réponse : embedding, plus StoryArc ou Agent Mode s'ils sont actifs » (`Doc/features/action-page-tools.md:37`). Cette réalité contredit l'étiquette « Rien n'est envoyé » du README et des cartes UI (voir 9.9).
- **Exactitude** : la réponse est un aperçu ; la sélection finale peut différer de ce que le prompt retiendra, car le prompt n'est connu qu'à l'envoi.

### 9.3.4 Contexte, tableau de bord RP, revue et éditeur

La page **Context** montre le rapport de la dernière réponse et un simulateur de fenêtre de contexte (sans modifier les réglages de génération), puis une carte **Roleplay review** repliable et l'éditeur de relations (`src/features/diagnostics/diagnostics-dialog-markup.js:473-495`). La revue est une lecture, à l'exception explicite de l'édition d'audience et des relations :

| Outil | Ce qu'il fait | Écrit / appelle | Limite | Source |
|---|---|---|---|---|
| **Review story** | Filtre les événements **vérifiés** de la branche active ; 100 derniers ; évolution des personnages, relations, « qui sait quoi », chronologie, fils et conséquences ; montés dans le **tableau de bord RP** | Lecture seule (sauf l'édition d'audience décrite ci-dessous) | Ne voit que les 100 derniers événements vérifiés ; le graphe de noms ne prouve ni possession ni connaissance | `src/features/diagnostics/rp-review.js:31-51`, `:53-75` ; `src/features/diagnostics/rp-dashboard.js:55-110` |
| **Check lorebooks / Token history** | Santé des lorebooks du chat ; 20 dernières générations (tokens, taux d'utilisation, blocs répétés) | Lecture locale | — | `src/features/diagnostics/rp-review.js:91-99` |
| **Count block tokens** | Compte les blocs de la dernière génération et le texte World Info avec le tokenizer de l'hôte | Appels au tokenizer de l'hôte, pas de LLM | Comptage avant les derniers ajustements de budget | `src/features/diagnostics/rp-review.js:79-90` ; `README.md:620` |
| **Compare by meaning** | Compare jusqu'à 8 résumés et 16 passages World Info par similarité | **Envoie ces textes au fournisseur d'embeddings** ; aucun texte supprimé | Les affirmations opposées peuvent être proches ; indicateur, pas verdict | `src/features/diagnostics/rp-review.js:22-24`, `:107-108` ; `README.md:622` |
| **Who knows this memory?** | Édite `informed_characters` d'un événement vérifié | **Écrit** l'événement et le ré-embarque ; confirmation par une question d'audience | Si le chat ou la collection change, ou si le stockage diffère, l'enregistrement est refusé | `src/features/diagnostics/rp-audience.js:16-27`, `:44-67` ; `src/features/diagnostics/rp-review.js:58-78` |
| **Relationship note** | Édite une ligne `A → B — note` sous la section « Relationships » de la Story State du chat ; ajout, modification, suppression | **Écrit** la Story State locale (pas d'appel LLM) ; vérifie la relecture ; refuse les macros/balises | N'agit que sur le format exact et une seule section ; ne touche pas une prose libre | `src/features/diagnostics/rp-editor.js:24-45`, `:112-146` |

Le tableau de bord n'affiche que les 20 derniers résultats de la sélection et masque les révélations privées ; il n'écrit rien (`src/features/diagnostics/rp-dashboard.js:28-53`, `:101-106`). La revue complète est décrite dans le README (`README.md:489-499`).

**Sous-outils de la carte Contexte.** Le gestionnaire de contexte ajoute aussi :
- **Same fact** et **Possible changes to canon** : comparaisons locales d'affirmations simples en français et en anglais (vie/mort, mariage, capitale, résidence, propriété, captivité, conscience, visibilité, confiance, loyauté) ; aucun LLM, mais les rapprochements restent indicatifs et la chronologie doit être vérifiée (`src/features/diagnostics/diagnostics-dialog-markup.js:551-565` ; `README.md:636-646`).
- **Host breakdown** et **VectTauri before World Info scan** : ventilation des tokens fournie par l'hôte et des blocs préparés avant le scan World Info ; les valeurs préfixées de ≈ sont des estimations à trois octets par token (`src/features/diagnostics/diagnostics-dialog-markup.js:537-549`).
- **Memory budget (bytes)** : instantané propre à la dernière réponse — octets réels par bloc contre cap, source du budget, blocs écartés, minima protégés et dépassements. Il précède la compression du lore et ne constitue pas un plafond dur absolu (`src/features/diagnostics/diagnostics-dialog-markup.js:715-724` ; section 6.7).


### 9.3.5 Journalisation

- **Niveaux** : `error` et `warn` toujours affichés ; `lifecycle`, `verbose`, `trace` filtrés par `debug_verbosity` (off par défaut, puis lifecycle, verbose, trace) ; **domaines** indépendants `raw_llm`, `qdrant`, `standard`, `injection`, `agent`, `rerank` (`src/sillytavern/log.js:1-67` ; `src/index.js:426-441`).
- **Interface** : carte **Debug** de la page Action, sélecteur de verbosité et interrupteurs par domaine ; « Compare re-rank » double le coût du re-rank (`src/features/settings-panel/action-page-markup.js:36-45`, `:106-118`).
- **Contenu et secrets** : `trace` journalise le contenu (texte envoyé/reçu, aperçus) et `raw_llm` la réponse brute par fenêtre ; ces niveaux sont donc à éviter sur des chats privés ou des journaux partagés. Les logs vont uniquement à la console ; aucun fichier de log n'est écrit par VectTauri. Les erreurs fournisseur passent par `readErrorBody`/`redactKeyMaterial` (voir 9.6), et les tests `credential-safety` interdisent qu'un texte affiché ou journalisé soit construit à partir d'une clé, même masquée (`tests/credential-safety.test.js:136-161`). Le test `log-content-dumps` couvre les journaux de contenu (`tests/log-content-dumps.test.js:29-40`).

### 9.3.6 Choisir le bon outil

**Choisir le bon outil.** Query Tester, `/vf-search`, `VectFox.eventBase.search()` et `search_memory` font la vraie recherche EventBase (modes compris) ; Recall Lab fait la vraie recherche mais **force les modes off** et n'envoie que les embeddings de requête ; `where_were_we` ne fait aucun appel ; Test connection envoie un court message fixe ; les Production tests testent embeddings, stockage et algorithmes, pas une recherche EventBase. Parmi les contrôles de Diagnostics, les Production tests créent des collections `vf_test_*` ; les checks d'infrastructure créent puis retirent aussi une sonde `VectFox_diag`. Les Production tests et cette sonde sont les seules créations temporaires de Diagnostics ; les outils de recherche et d'évaluation n'écrivent rien.

## 9.4 API publique, outils Agent, commandes et reçu mémoire

### 9.4.1 L'objet `VectFox` et ses événements

- **Version et capacités** : `apiVersion: '2.1.0'`, capacités déclarées `events`, `chat`, `settings`, `eventbase.read`, `chat.messageSource`, `eventbase.collections`, `eventbase.write`, `lorebase.read`, `lorebase.write`, `entitylore.read`, `entitylore.write`, `eventbase.search` (`src/features/public-api/public-api-core.js:18-35`). L'objet est gelé et construit par `buildPublicApi` (`:694-738`).
- **Cycle de vie** : `publishPublicApi()` expose l'objet avant l'initialisation ; `whenReady()` résout quand `announcePublicApiReady()` a marqué prêt et émis `vectfox_ready` une seule fois (`src/features/public-api/public-api.js:291-318`). Les appels répondent `not-ready` avant (`:245-248`).
- **Groupes** : `chat` (`getChatId`, `getCollectionInUse`, `registerMessageSource`) ; `getSettingsSnapshot()` (liste blanche de 9 réglages + `enabled`, `requestMarkEnabled`, `writeQuestionsSuppressed`, gelée, sans clés) ; `eventBase` (`listEvents`, `listCollections`, `search`, `updateEvent`, `deleteEvents`) ; `loreBase` (`listBooks`, `readBook`, `setSelection`, `setLock`, `newSelection`, `renameSelection`, `deleteSelection`, `setKeys`, `regenerateKeys`, `writeMissing`) ; `entityLore` (`listCharacters`, `lock`, `allowAgain`, `writeNow`, `catchUp`, `runNow`) (`src/features/public-api/public-api-core.js:93-105`, `:286-294`, `:694-738` ; `src/features/public-api/public-api.js:121-180`).
- **Abonnements et message sources** : `on(name, handler)` n'accepte que les sept événements publics (sinon avertissement et no-op) ; `off` retire l'écouteur ; un événement est émis sans attendre les écouteurs (`src/features/public-api/public-api.js:252-286`). Une extension peut aussi déclarer un résumeur (*message source*) que VectTauri interroge pour chaque message lu en ordre d'histoire ; maximum 32 sources, doublon owner+function dédupliqué, erreurs signalées une fois par type (`src/features/public-api/public-api.js:140-180`).

| Événement | Payload | Quand | Source |
|---|---|---|---|
| `vectfox_ready` | `{ apiVersion }` | Une fois à la fin du démarrage | `src/features/public-api/public-api-core.js:118-120` |
| `vectfox_eventbase_synced` | `{ chatId, collectionId, eventsAdded, windowsProcessed }` | Fin de chaque run EventBase (fini, arrêté ou échoué) | `:129-131` |
| `vectfox_eventbase_events_deleted` | `{ chatId, collectionId, eventIds }` (`null` si collection vidée) | Suppression d'événements dans l'onglet | `:139-141` |
| `vectfox_eventbase_collection_changed` | `{ chatId, collectionId }` | Collection en usage changée, ou autre chat ouvert | `:150-152` |
| `vectfox_lorebase_book_changed` | `{ bookName }` | Sélections, verrous ou clés d'un livre changés (groupés ~1 s) | `:160-162` ; `Doc/developers/public-api.md:199-203` |
| `vectfox_entitylore_changed` | `{ chatId }` | Run Entity-Lore fini ou fiche/verrou changé | `:169-171` |
| `vectfox_llm_call_finished` | `{ feature, connection, profileName, provider, model, durationMs, outcome, usage? }` | Fin d'un appel LLM de VectTauri ; aucun ID/clé ; `usage` seulement si rapporté | `:188-207` |

### 9.4.2 Écritures d'extensions et page PublicAPI

- **Groupes d'écriture** : `lorebase`, `entitylore`, `eventbase` (`src/features/public-api/public-api-questions-core.js:21-25`). Chaque groupe est demandé **une fois par extension et par chargement de page** ; la question s'ouvre sur **Deny** et prévient que « les suivantes » seront refusées aussi (`:51-65`, `:166-193`). Supprimer des événements ou une sélection repose une question à chaque fois (`:235-247` ; `src/features/public-api/public-api-eventbase.js:296-330`).
- **Portée de l'accord** : `owner` est une chaîne fournie par l'appelant, sans vérification d'identité ; la seule barrière est la question posée à l'utilisateur (`src/features/public-api/public-api-questions-core.js:38-47`). Les réponses sont conservées pour la page seulement (un rechargement les oublie).
- **Suppress all warnings** : interrupteur de la page PublicAPI qui autorise **toutes** les écritures d'extensions, suppressions comprises, sans question ; il est enregistré dans les réglages (`public_api_write_questions_suppressed`) et se pose après une confirmation (`src/features/settings-panel/publicapi-page-markup.js:40-50` ; `src/features/settings-panel/publicapi-writes-card.js:17-61`). **À nuancer** : la carte annonce « A reload forgets them », vrai pour les réponses par extension, mais **faux pour cet interrupteur** qui persiste dans les réglages ; un utilisateur peut donc le croire réinitialisé après rechargement (inféré). L'interface ne le signale pas.
- **Page PublicAPI** : Request mark (off par défaut), Other extensions' writes (une ligne par extension, interrupteurs par groupe), Suppress all warnings ; note invitant à passer en vue Advanced pour les réglages nommés par le guide développeur (`src/features/settings-panel/publicapi-page-markup.js:31-50`, `:102-113`). **Request mark** ajoute une propriété symbole `Symbol.for('vectfox.internal-request')` au `AbortSignal` des requêtes de VectTauri ; rien du contenu envoyé ne change (`src/features/public-api/public-api-core.js:210-235`).
- **Limites vérifiées** : `listEvents` (alimentation incrémentale par numéros de changement), `search`, `updateEvent` et `deleteEvents` ne fonctionnent que sur **Qdrant** et répondent `backend-unsupported` ailleurs ; `search` exige `owner`, prend ≤ 20 000 caractères et coûte les appels d'une réponse ; `deleteEvents` accepte 1 à 100 IDs ; `listEvents` lit la collection nommée ou celle du chat ouvert (`src/features/public-api/public-api-eventbase.js:8`, `:164-193`, `:218-245`, `:269-289`, `:301-345` ; `src/features/public-api/public-api-core.js:72-81`). Le README ne signale que les écritures comme limitées à Qdrant (voir 9.9).
- **Événements** : ils sont émis sur `eventSource` de SillyTavern sans attendre les gestionnaires ; un gestionnaire lent bloque nonetheless les autres extensions du même événement, et un `handle` qui ne résout jamais n'empêche pas VectTauri d'avancer (`src/features/public-api/public-api-core.js:115-207` ; `Doc/developers/public-api.md:173-183`).

### 9.4.3 Outils mémoire de l'agent TauriTavern

Enregistrés seulement si l'hôte expose `window.__TAURITAVERN__.api.agent.tools.register` (TauriTavern 2.4.0+) ; sinon rien n'est enregistré, sans erreur. L'enregistrement a lieu **après** la disponibilité de l'API publique, sans être attendu (`src/features/agent-tools/agent-tools.js:499-555`, `:562-575` ; `src/index.js:1042-1045`).

| Outil | IDs stables | Rôle | Limites | Coût | Source |
|---|---|---|---|---|---|
| `search_memory` | `extension/vecttauri:search_memory` | Lance la recherche EventBase de la réponse sur le chat ouvert, sans injection, et renvoie une liste compacte d'événements | `query` non vide ≤ 20 000 caractères ; `limit` 1–20, défaut 8 ; autre chat ou session refusés ; une requête d'un autre chat n'est jamais lue ; remplace l'affichage **Last retrieval** mais pas le reçu du dernier message | Embedding + routeur StoryArc ou planificateur Agent Mode s'ils sont actifs ; délai de la recherche de réponse | `src/features/agent-tools/agent-tools-core.js:38-51`, `:122-157` ; `src/features/agent-tools/agent-tools.js:300-350` ; `Doc/features/agent-tools.md:38-98` |
| `where_were_we` | `extension/vecttauri:where_were_we` | Récapitulatif local : derniers événements vérifiés, fils ouverts, note Story State si active | `limit` 1–20, défaut 10 ; `threadLimit` 1–30, défaut 12 ; Story State tronquée à 4 000 caractères ; autre backend, autre chat ou session refusés | **Aucun** appel modèle/embedding | `:159-190` ; `src/features/agent-tools/agent-tools.js:380-470` ; `Doc/features/agent-tools.md:100-160` |

Les deux outils déclarent `contexts: ['chat']`, lisent **le chat ouvert uniquement** et vérifient la cible avant et après la lecture ; une session est refusée (`session-unsupported`), un autre chat aussi (`chat-mismatch`) (`src/features/agent-tools/agent-tools-core.js:29-36` ; `src/features/agent-tools/agent-tools.js:154-179`, `:277-283`). Ils doivent être autorisés dans le profil Agent (`tools.allow`). **Non vérifié** : aucun test sur un hôte TauriTavern réel ni sur un agent lancé ; le contrat est couvert par un faux hôte (`README.md:1197` ; `Doc/features/agent-tools.md:172-183`).

### 9.4.4 Slash commands

Six commandes, enregistrées au démarrage (`src/features/slash-commands/slash-commands.js:41-169` ; `src/index.js:962`) et testées (`tests/slash-commands.test.js:97-104`) :

| Commande | Effet | Coût / garde-fou |
|---|---|---|
| `/vf-search [return=…] [texte]` | Renvoie le texte qu'EventBase injecterait, ou les événements avec `return=object` | **Confirmation à chaque fois** (routeur/planificateur + embedding) ; refus = aucun appel ; `return=` avant le texte |
| `/vf-status [return=…]` | État du chat comme AutoSync : allumé, collection en usage, auto-sync, messages lus/non lus, fenêtres en échec, refus de purge conservé | Aucun appel si VectTauri est éteint |
| `/vf-enable [return=…] [on\|off\|toggle]` | Interrupteur général | Confirmation quand l'état change |
| `/vf-sync` | Lit ce qu'EventBase n'a pas lu, après confirmation | Réponse : `read`, `up-to-date`, `cancelled`, `stopped`, `failed`, `busy`, `no-chat`, `no-collection`, `new-collection`, `no-model` |
| `/vf-vectorize start=<ID> end=<ID> [again=true]` | Lit une plage de messages par IDs | `again=true` relit et remplace ; chaque borne s'étend à la fenêtre |
| `/vf-browser` | Ouvre le Database Browser | — |

`/vf-sync` et `/vf-vectorize` fonctionnent même interrupteur éteint (`README.md:1034`). La validation des arguments est testée (`tests/slash-commands-core.test.js:149-165`). Les commandes appellent les mêmes routes que les boutons (`src/features/slash-commands/slash-commands.js:1-5`).

### 9.4.5 Menu baguette, « Where were we? » et reçu mémoire

- **Menu baguette** : trois lignes — **Menu** (panneau), **Last reply's lore** (entrées de lorebook présentes dans le prompt de la dernière réponse, en bleu LoreBase / vert SillyTavern), **Where were we?** (récapitulatif local : 10 derniers événements de la branche, fils ouverts, note Story State ; aucun appel modèle, rien n'écrit ; chaque événement ouvre sa **Source**) (`src/features/settings-panel/wand-menu-markup.js:7-26` ; `README.md:981-985`).
- **Reçu mémoire** : sous la dernière réponse **texte** uniquement, affiche `trace.injectedCount` (« 1 souvenir utilisé » / « N souvenirs utilisés » en français, « N memories used » en anglais), **pas** le nombre d'attendus trouvés ; un clic ouvre **Last retrieval** sur cette trace (`src/features/recap/memory-receipt.js:33-35`, `:103-124`). Il exige une trace **finalisée** après le début de la génération et `injectedCount > 0` (`:104-111`). Il ne vit que dans le DOM ; un swipe, un changement de chat ou un rechargement le retire, et un nouveau reçu remplace l'ancien (`:30`, `:127-140`). Il ignore les messages média, système, utilisateur et les commandes, et ne s'affiche pas sous une image (`:18-22`, `:60-100`, `:103-104`).
- **Cette trace est distincte de Last retrieval** : la recherche de test (Query Tester, Recall Lab, `/vf-search`, API, agent) remplace la trace « dernière recherche » mais **pas** la trace « dernière réponse » que compte le reçu (`src/shared/retrieval-trace.js:260-295`, `:342-345`). Les traces sont en mémoire, jamais persistées, limitées à 10 chats et 60 candidats (`:10-11`, `:25`, `:29-31`).

## 9.5 Database Browser, import/export, sauvegardes et interfaces

### 9.5.1 Database Browser et Chunk Visualizer

- **Pages et actions** : **Collections** (filtres type/verrou/pause/nom, sélection multiple, actions groupées, import, export, compaction, suppression, réglages, lien vers les chunks ; pause/reprise, renommer, réglages, afficher les chunks, exporter JSON/PNG, compacter, supprimer), **Search** (recherche multi-collections par sens + filtre de mots-clés, score minimum), **Size Inspector** (collections triées par plus grosse entrée, pages de 50) (`src/features/database-browser/database-browser-markup.js:46-52`, `:106-229`, `:219-230` ; `src/features/database-browser/size-inspector.js:82-90`). Liens StoryArc : export/import/suppression, comptés par page de 50 événements (`src/features/database-browser/database-browser-markup.js:190-196` ; `README.md:958`).
- **Chunk Visualizer** : recherche, filtre, tri, **Load at most** ; ouvre un événement pour changer son texte (ré-embarqué), le supprimer, l'épingler/désépingler ; affiche **Event ID** et **Point hash** ; bouton **Source** ; liens StoryArc conservés ; avertissement et pastille **Kept after deleted end** si la purge de fin de chat a été refusée (`src/features/database-browser/chunk-visualizer.js:114-135`, `:313-327`, `:510-580`, `:641-655` ; `src/features/database-browser/chunk-visualizer-markup.js:335-368` ; `README.md:960`).
- **Source** : lecture seule, sans modèle, embedding ni réseau ; lit les messages du **chat ouvert** en ordre d'histoire et affiche un statut : **Verified**, **Changed since it was read**, **Moved**, **Missing**, **Positions only (not verified)**, **No source** ; tout est inséré en `textContent` (`src/features/eventbase/eventbase-source.js:1-27` ; `README.md:960`). Limites : un souvenir d'un autre chat/archive ressort souvent Changed/Missing, un ancien événement sans empreintes n'a que ses positions, une séquence ambiguë montre le premier endroit (`README.md:1196`).
- **Écritures** : éditer un chunk ou une audience ré-embarque et coûte un appel d'embedding ; supprimer retire aussi épingles et liens StoryArc/`updates` ; la suppression multiple est confirmée (`src/features/database-browser/chunk-visualizer.js:482-579` ; `README.md:960`).

### 9.5.2 Export, import et carte PNG

- **Export JSON** : fichier `.vectfox.json` avec chunks, texte et métadonnées, réglages de collection, statistiques, éventuellement `truncated` ; limite de lecture **50 000 chunks** (un export à cette taille est signalé tronqué) ; le fichier refuse d'être téléchargé s'il dépasse la limite d'import de **400 Mio** (`src/features/collections/collection-export.js:70`, `:78-80`, `:493-520`, `:611-618`, `:650-668`, `:1534`).
- **Export PNG** : carte PNG contenant le JSON compact dans un chunk `zTXt` (mot-clé `VectFox`) ou, sans compression disponible, en `tEXt` base64 ; la lecture est bornée à **128 Mio décompressés** par un budget partagé entre tous les chunks texte, ce qui protège contre les bombes de décompression (`src/features/collections/png-export.js:5-17`, `:33-50`, `:72-110` ; `src/features/collections/collection-export.js:116-140`). Ce n'est pas du chiffrement.
- **Import** : lit JSON ou PNG, valide la forme et la version, montre une progression (worker hors thread principal si disponible, sinon repli sur le thread principal), demande une confirmation qui nomme ce qui est remplacé et ce qui est conservé (liens StoryArc, fusions, Entity-Lore, verrous, auto-sync, pause), puis écrit ; en cas d'échec, une copie de la collection remplacée est restaurée (trois essais) ; une collection de **≥ 50 000 chunks** n'est pas remplacée, sa copie ne pouvant être complète ; sur Standard, un chunk est d'abord ré-embeddé pour vérifier que le fournisseur répond (`src/features/collections/collection-export.js:705-906`, `:1061-1190`, `:1385-1420`, `:1604-1652` ; `src/features/collections/import-file-worker.js:1-8` ; `README.md:954-956`). **Limite** : le code ne chiffre ni ne signe ces fichiers ; un export contient tout le texte et les vecteurs de la collection.
- Tests ciblés : `tests/collection-import-core.test.js`, `tests/collection-import-rollback.test.js`, `tests/database-browser-collection-import.test.js`, `tests/png-decompression-bound.test.js` (tous passés dans le lot du 9.8).

### 9.5.3 Sauvegardes locales et purge

- **Back up now** : exporte la collection EventBase active et la range dans **IndexedDB** (`vecttauri-backups/snapshots`), clé = `[compte, registryKey]`, une seule copie par compte et collection ; **Automatic local backup** (option RP) l'actualise après une synchronisation, au plus une fois par heure ; un export vide ou tronqué est refusé sans écraser la copie précédente (`src/features/settings-panel/local-backups.js:1-61` ; `src/features/settings-panel/rp-options.js:19`, `:145-172`).
- **Local backups** : liste, **Download JSON** (coupe le stockage et permet la restauration hors TauriTavern), suppression confirmée ; la copie est **non chiffrée** et locale au WebView (`src/features/settings-panel/rp-options.js:19`, `:57-83`).
- **Purge everything** : supprime tout le dossier de vecteurs local, **toutes les sauvegardes locales**, puis réinitialise tous les réglages VectTauri sauf l'interrupteur général ; si les vecteurs ou les sauvegardes ne peuvent pas être supprimés, rien n'est réinitialisé (`src/features/settings-panel/action-page.js:73-100`). **Clean up corrupted** et **Clean up locks** sont des actions séparées, confirmées (`src/features/settings-panel/action-page.js:103-135`, `:271-273`). Un serveur Qdrant conserve ses données (`README.md:384-390`).
- **Limite de test** : `local-backups.js` n'a pas de plancher de couverture (IndexedDB, exercé par le replay navigateur) ; le dernier relevé donne 29,4 % de lignes (`audit-ia/evidence/npm-test-coverage.log:8562`).

## 9.6 Sécurité et confidentialité

### 9.6.1 Clés et secrets

- **Aucune clé dans les réglages** : `_api_key` est interdit dans `defaultSettings` (test d'invariant), et la migration de démarrage déplace les anciens champs en clair vers les slots de secrets de SillyTavern puis les supprime, même si l'écriture du secret échoue (`tests/credential-safety.test.js:60-69` ; `src/shared/api-keys.js:296-476`).
- **Chemins de lecture et boîtes de clé** : VectTauri ne relit jamais la valeur d'une clé depuis SillyTavern (`/api/secrets/view`/`findSecret` interdits ; seul `builtin-credentials.js` interroge `/api/secrets/find` hors TauriTavern, avec verrouillage après un 403) ; la copie locale est stockée via l'API `store` de TauriTavern (`__vecttauri_credentials`), utilisée par le shim d'embeddings et Jev ; Jev n'est jamais demandé à l'hôte (`tests/credential-safety.test.js:52-69`, `:83-103` ; `src/features/vector-backend/builtin-credentials.js:1-20`, `:95-175` ; `src/features/settings-panel/jev-key-box.js:1-4`). Une clé collée est écrite dans chacun des slots SillyTavern du fournisseur et une copie locale est faite ; la boîte est vidée ; un échec d'écriture n'est jamais présenté comme un succès ; une clé supprimée est vérifiée absente (`src/features/settings-panel/api-key-boxes.js:1-10`, `:77-146` ; `tests/api-key-boxes.test.js:116-127`).
- **Expurgation** : `redactKeyMaterial` remplace toute forme de clé, y compris masquée et les URL avec identifiants ; `readErrorBody` fait passer les erreurs par ce filtre ; `redactUrl` retire les valeurs de paramètres (`src/shared/server-error-text.js:1-43`, `:87-100`). Les tests `credential-safety` couvrent l'absence de header `Authorization` hors shim, l'absence de clé dans les corps de requête de chat, l'absence de proxy ou de secret dans les URL, et l'absence de texte affiché/journalisé construit depuis une clé (`tests/credential-safety.test.js:83-161`).
- **Risques résiduels** : la copie locale dans le store de l'hôte et les sauvegardes/export ne sont **pas chiffrés par VectTauri** (valeur passée telle quelle ; le chiffrement au repos par TauriTavern n'est pas vérifié) ; ne pas partager les exports. Jev reçoit sa clé et son texte de livre uniquement (`src/features/settings-panel/jev-key-box.js:2-4`).

### 9.6.2 Ce qui part chez les fournisseurs

| Déclencheur | Donnée envoyée | Preuve / garde-fou |
|---|---|---|
| Toute recherche (réponse, Query Tester, `/vf-search`, API, agent, Recall Lab) | Le **texte de requête** au fournisseur d'embeddings | `src/features/recall-lab/recall-lab-runner.js:172` ; `src/features/recall-lab/recall-lab-markup.js:107` ; `Doc/features/action-page-tools.md:37` |
| Extraction EventBase | La **fenêtre de messages** nettoyée + prompt d'extraction au modèle d'extraction | `src/features/eventbase/eventbase-extractor.js:238-255` |
| Liens StoryArc / Agent Mode / StoryArc | Texte de chaque événement + jusqu'à 13 précédents (liens) ; question/contexte au routeur ou au planificateur (recherche) | `src/features/settings-panel/settings-panel.js:231` ; `README.md:881` ; `src/features/eventbase/agentic-retrieval.js:97-112` |
| LoreBase, Entity-Lore, Living Lore | Titres, clés, descriptions, événements et passages nécessaires aux choix/écritures | Décrit dans `README.md:761`, `:791-820` ; `Doc/features/action-page-tools.md` |
| Revue RP et similarité | Compare by meaning : jusqu'à 8 résumés + 16 passages World Info ; audience : l'événement modifié est ré-embeddé ; quote similar wording : jusqu'à 30 expressions | `src/features/diagnostics/rp-review.js:22` ; `src/features/diagnostics/rp-audience.js:44` ; `src/features/settings-panel/chathistory-page-markup.js:114` ; `README.md:560` |
| Tests de connexion | Un message fixe (« connection test ») ou une question inventée pour Jev, jamais le chat | `src/features/llm-provider/connection-test.js:5` ; `src/features/settings-panel/core-page-markup.js:143`, `:202` ; `src/features/settings-panel/worldinfo-page-markup.js:118`, `:148` |
| Production tests | Texte de test fixe, écritures et embeddings réels sur le backend configuré | `src/features/diagnostics/production-tests.js:163-173`, `:231-249` |
| Recall Lab | Uniquement les embeddings de requête ; **aucune** extraction, aucun texte d'événement envoyé au modèle d'extraction | `src/features/recall-lab/recall-lab-runner.js:17-20`, `:45-54` |

**Frontières utiles** : Query Tester et `/vf-search` **ne sont pas** des outils « sans envoi » (leur documentation technique le reconnaît) ; Recall Lab est le seul outil de recherche qui force les modes off et garantit l'absence d'appel d'extraction. La liste exhaustive des prompts par fonctionnalité relève des sections 5 à 8.

### 9.6.3 Rapports, journaux et partage

- Le rapport Recall Lab contient prompts, URL de fournisseurs (hôte/chemin), budgets, questions, notes et, en mode deux collections, des résumés — relire avant partage (`README.md:374`). L'expurgation par nom de clé n'est pas une garantie de non-sensibilité (`Doc/features/recall-lab.md:149-162`).
- Le rapport Diagnostics est copié dans le presse-papiers avec expurgation des motifs de clés et des URL ; il contient versions, chemins de fournisseurs et messages d'erreur (`src/features/diagnostics/diagnostics-dialog-core.js:102-140` ; `src/features/diagnostics/diagnostics-dialog.js:252-296`).
- Les journaux console ne sont pas persistés, mais `trace` et `raw_llm` peuvent contenir le contenu des prompts et des réponses (`src/sillytavern/log.js:42-64`).
- La télémétrie de session (embedding, usage modèle) ne conserve ni texte, ni URL, ni clé (`README.md:340` ; `src/features/vector-backend/embedding-usage.js`).

### 9.6.4 Multi-comptes, collections et permissions

- **Propriété** : une collection est de ce compte si son ID nomme une de ses personas (handle), ou si ses métadonnées portent un `creatorHandle`, ou si un de ses chats y est verrouillé (`src/features/collections/collection-ownership-core.js:1-36`). Le registre découvre aussi les collections d'autres comptes ; la migration de démarrage supprime le champ `eventbaseProgress` que VectTauri avait pu y poser (`src/app/settings-migration-eventbase-records-of-other-accounts.js:18-35`).
- **Le filtre de visibilité est un filtre d'affichage** : le Database Browser et le Size Inspector masquent les collections d'autres personas, sauf `superadmin` ; ce n'est **pas** un contrôle d'accès, et une personne qui connaît l'ID peut charger la collection (`src/shared/collection-visibility.js:4-11`, `:28-49` ; `src/features/database-browser/database-browser.js:584-594`). Le commentaire du code le dit explicitement.
- **Isolation réelle** : elle dépend du plugin/Qdrant ; Qdrant n'a pas de contrôle d'accès par utilisateur dans son installation par défaut (`README.md:1211`). Les vecteurs LoreBase sont séparés par handle de compte (`src/sillytavern/user.js:1-5`). `superadmin` vaut `false` par défaut et n'est pas exposé dans l'UI (`src/index.js:546-550`).
- **Permissions des extensions** : l'API publique permet à toute extension de la page de lire le chat ouvert et de **demander** des écritures ; l'accord est mémorisé par `owner` déclaré et par groupe, pour la page ; « Suppress all warnings » persiste et supprime toute question (voir 9.4.2). Les outils Agent refusent une session ou un autre chat, mais tournent avec les droits de l'utilisateur courant. Ce ne sont pas des frontières de sécurité entre extensions.
- **Sauvegardes** : les copies locales et les exports ne sont pas chiffrés ; un accès au profil WebView ou au disque les expose (`src/features/settings-panel/local-backups.js:1-3` ; `src/features/settings-panel/rp-options.js:19`).
- **Non vérifié** : aucun test sur un hôte TauriTavern réel (Agent, WebView, store, permissions), ni sur un Qdrant réel avec l'API publique ou les scripts d'évaluation ; le chiffrement au repos du store d'extension et d'IndexedDB n'est pas documenté dans le code ; les « 14 rapports » de Recall Lab ne sont pas re-vérifiés au-delà des journaux fournis.

## 9.7 Performances, coûts et limites

| Sujet | Coût / comportement | Limite / garde-fou | Source |
|---|---|---|---|
| Recall Lab | 1 embedding par question et par profil (cache exact possible), A puis B | Pas d'écriture, pas d'extraction, modes off ; lecture complète des collections en deux-collections (pages de 500) | `src/features/recall-lab/recall-lab-runner.js:172`, `:226-252` ; `src/features/recall-lab/recall-lab-eventbase.js:31`, `:192-226` |
| Production tests | Vrais embeddings/écritures, collections temporaires | Nettoyage `finally` + balayage ; collections préexistantes préservées ; facturation possible | `src/features/diagnostics/production-tests.js:274-285` ; `README.md:329` |
| Backend health | Sonde toutes les 5 s tant que la page est ouverte | Compteurs de session, non persistés, pas de coût USD pour les embeddings | `src/features/diagnostics/diagnostics-dialog.js:47`, `:360-361` ; `README.md:340`, `:418` |
| Cache d'embeddings | Réduit requêtes et latence ; 256 entrées LRU de session | Clé = fournisseur + modèle + endpoint + dimension + empreinte SHA-256 ; cache vidé au changement de modèle/profil | `src/features/vector-backend/embedding-cache.js:37-38`, `:63-78` ; `README.md:418` |
| Export/import | Export complet des chunks (pages jusqu'à 50 000) ; parsing en worker si possible | Import ≤ 400 Mio ; PNG ≤ 128 Mio décompressés ; copie de rollback refusée ≥ 50 000 chunks | `src/features/collections/collection-export.js:80`, `:1184-1188`, `:1534` ; `src/features/collections/png-export.js:47-50` |
| Sauvegarde locale | JSON complet de la collection, au plus 1 fois/h | Refuse vide/tronqué ; IndexedDB ; non chiffrée ; `Purge everything` l'efface | `src/features/settings-panel/local-backups.js:51-62` ; `README.md:503` |

**Ce qui n'a pas été mesuré** : latence réelle de bout en bout sur TauriTavern, consommation mémoire des gros chats, coût réel des runs complets (14 rapports / protocole recalculés à partir des journaux fournis), comportement sur plusieurs chats/modèles d'embedding. Les « preuves » de performances du dépôt sont des mesures ponctuelles sur un seul chat (Sam Ashina, 89/166 événements, `qwen3-embedding-8b`).

## 9.8 Tests, CI et preuves

- **Porte locale (`npm test`)** : ESLint, knip (2 passes dont `--production`), jscpd (doublons, baseline), graphe d'imports (`depcruise`), noms exportés, imports d'hôte, signal de requête de profil, puis `vitest run` (`package.json:12`). Les contrôles hôtes exigent un checkout SillyTavern (`ST_ROOT`) ; sans lui, ils sont ignorés en local et échouent sous `CI=true` (`README.md:1380`).
- **CI GitHub** (`.github/workflows/phase0-ci.yml`) : Node 24, SillyTavern épinglé `82b64a45…` (1.19.1), mvu-helper épinglé ; `npm ci`, audit des dépendances de production (`--audit-level=high`), `npm test`, couverture + planchers, replay Chromium (`:61-92`). Le job WebKitGTK est **expérimental et non bloquant** (`continue-on-error`, `:94-122`). La suite e2e Playwright n'est **pas** dans la CI (login interactif, chat réel, un test payant) (`:124-128`).
- **Couverture** : seuils globaux 78 % lignes, 79 % instructions, 74 % branches, 85 % fonctions (`vitest.config.js:73-77`) et **48 planchers par module** + 10 modules UI/mountless signalés sans plancher (`tools/check-coverage-floors.mjs:104-114` ; `tests/docs-truth.test.js:237-260`). Les 5 modules Recall Lab ont des planchers dédiés (`tools/check-coverage-floors.mjs:92-96`) ; les relevés du dernier `npm run test:coverage` sont 90,1 / 99,2 / 100 / 98,8 / 97,6 % de lignes (`audit-ia/evidence/npm-test-coverage.log:8551-8555`).
- **Contrat documentaire** : `tests/docs-truth.test.js` verrouille le nombre de fichiers de test (412), les compteurs README (7 719), les planchers et de nombreuses affirmations normatives (`tests/docs-truth.test.js:237-279`). Les README et la roadmap doivent être mis à jour avec ces chiffres. **Limite** : ce test vérifie la présence des phrases/constantes, pas la véracité de chaque promesse fonctionnelle.
- **Modules sensibles non plancher** : `production-tests.js` (22,8 % lignes), `configuration-checks.js` (8,6 %), `local-backups.js` (29,4 %), `database-browser.js` (77,3 %), `size-inspector.js` (85,2 %), `settings-panel.js` (48,3 %) sont **signalés** mais pas bloquants (`audit-ia/evidence/npm-test-coverage.log:8557-8567`). Le replay navigateur couvre les sauvegardes IndexedDB et l'import worker (`:87-92` du workflow).
- **Tests rejoués pour cette section** (tous verts le 2 janvier 2027) :

| Lot | Fichiers / tests | Résultat |
|---|---|---|
| Recall Lab | 7 fichiers (`recall-lab-core`, `runner`, `adapter`, `match-core`, `causes-core`, `fixture`, `ui`) — **142 tests** | 7/7 fichiers, 142/142 |
| Reçu, baguette, récap | 3 fichiers (`memory-receipt`, `wand-menu`, `recap-core`) — **39 tests** | 3/3 fichiers, 39/39 |
| Suite complète + couverture | `audit-ia/evidence/npm-test.log:8063-8068` ; `audit-ia/evidence/npm-test-coverage.log:8022-8031`, `:8569` | 411 réussis + 1 ignoré ; 7 719 réussis + 6 ignorés ; code 0 ; seuils globaux OK ; 48 planchers OK ; 10 modules signalés |

> **Lot « plateforme » non recompté.** L'agent de la section a exécuté un lot élargi de 25 fichiers (438 tests annoncés), mais sa composition exacte n'a pas été conservée ; le lot comprenait vraisemblablement `memory-receipt`, déjà compté dans le lot « Reçu, baguette, récap » ci-dessus. Ce total n'est donc pas présenté comme vérifié. Les 142 tests Recall Lab, les 39 tests de reçu/récap/baguette et la suite complète de 7 719 tests sont, eux, reproduits.

- **Trous de test confirmés** : les résultats historiques Recall Lab ne sont pas des tests ; la CI n'exécute pas de vrai hôte ni de vrai fournisseur ; l'e2e n'est pas automatisé ; les modules diagnostics destructifs et sauvegardes locales ne sont pas sous plancher.

## 9.9 Écarts et nuances de documentation

| # | Constat | Documentation / interface | Code / test | Statut |
|---|---|---|---|---|
| 1 | **Query Tester « rien n'est envoyé »** | `README.md:325` ; carte Action « Nothing is sent. » (`src/features/settings-panel/action-page-markup.js:98`) ; sous-titre Diagnostics « Nothing is sent. » (`src/features/diagnostics/diagnostics-dialog-markup.js:44`) | La recherche réelle envoie l'embedding de la requête et, si StoryArc/Agent Mode sont actifs, leurs appels modèle : `src/features/diagnostics/query-tester.js:4-5`, `:30-35` ; `src/features/eventbase/eventbase-workflow.js:1716`, `:1971-1978`. La doc technique le dit : `Doc/features/action-page-tools.md:37`. Aucun prompt n'est modifié | **Écart / ambiguïté** de formulation (coût et confidentialité) |
| 2 | **`eventBase.search()` limité à Qdrant** | `README.md:1273` le présente comme « une recherche identique à celle d'une réponse » ; les limites ne citent que les écritures (`README.md:1207`) | `src/features/public-api/public-api-eventbase.js:218`, `:238` renvoient `backend-unsupported` hors Qdrant ; le guide développeur le précise (`Doc/developers/public-api.md:425`, `:463-470`). L'outil Agent `search_memory`, lui, fonctionne sur Standard (`Doc/features/agent-tools.md:98`) | **À nuancer / omission README** |
| 3 | **Résultats Recall Lab non reproductibles depuis le dépôt** | `README.md:352`, `:1194` cite 14 rapports ; le journal des runs les analyse | Les 14 rapports sont des pièces jointes absentes (`Doc/formation/recall-lab-runs-2026-12-20.md:7`) ; le harnais du protocole est un test temporaire non commité (`Doc/formation/recall-lab-protocol-2026-12-20.md:16`) ; seuls les JSON de résultats sont fournis (`Doc/formation/recall-lab-protocol-results-2026-12-20.json:754-767`) | **Limite de preuve** (non vérifiable par exécution) |
| 4 | **« Provider Connectivity » et collections de test** | Nom du contrôle dans Diagnostics ; `README.md:329` ne cite que `vf_test_*` | `checkProviderConnectivity` ne fait qu'un contrôle statique du nom de fournisseur (`src/features/diagnostics/infrastructure-checks.js:568-583`) ; la connectivité réelle se teste par **Test connection** ; les contrôles d'infrastructure créent aussi une sonde `VectFox_diag` (`src/features/diagnostics/infrastructure-checks.js:38`, `:87-98`, `:261-286`) | **À nuancer / omission** |
| 5 | **Reçu mémoire et trace désactivée** | `README.md:987` : « n'apparaît pas si la trace de Last retrieval est désactivée » | Aucun contrôle d'interface ne règle `eventbase_inspector_enabled` ; l'inspecteur est actif sauf `false` explicite (`src/shared/retrieval-trace.js:63-66`) | **À nuancer / UX** |
| 6 | **« Suppress all warnings » et rechargement** | La carte annonce « A reload forgets them » (`src/features/settings-panel/publicapi-page-markup.js:42`) | Vrai pour les réponses par extension, faux pour `public_api_write_questions_suppressed`, enregistré dans les réglages (`src/features/settings-panel/publicapi-writes-card.js:17-61`) | **À nuancer** (attente de sécurité) |

### Sources principales

- Code : `src/features/recall-lab/*.js` ; `src/shared/lab-report.js` ; `src/shared/retrieval-trace.js` ; `src/features/diagnostics/*.js` ; `src/features/recap/*.js` ; `src/features/slash-commands/*.js` ; `src/features/public-api/*.js` ; `src/features/agent-tools/*.js` ; `src/features/database-browser/*.js` ; `src/features/collections/collection-export.js`, `png-export.js`, `import-file-worker.js` ; `src/features/settings-panel/*` ; `src/features/eventbase/eventbase-source*.js` ; `src/shared/api-keys.js`, `server-error-text.js`, `feature-gate.js`, `collection-visibility.js` ; `src/features/vector-backend/builtin-credentials.js`, `embedding-cache.js` ; `src/sillytavern/log.js` ; `src/index.js`.
- Tests : `tests/recall-lab-*.test.js` (7 fichiers) ; `tests/diagnostics-dialog.test.js` ; `tests/credential-safety.test.js` ; `tests/public-api*.test.js` ; `tests/agent-tools*.test.js` ; `tests/slash-commands*.test.js` ; `tests/memory-receipt.test.js` ; `tests/rp-review.test.js`, `rp-editor.test.js`, `rp-audience.test.js` ; `tests/collection-import-core.test.js` ; `tests/png-decompression-bound.test.js` ; `tests/api-key-boxes.test.js` ; `tests/docs-truth.test.js`.
- Documentation : `README.md` (sections Action, Database Browser, menu baguette, slash commands, API publique, vérification, limites) ; `Doc/features/recall-lab.md` ; `Doc/features/action-page-tools.md` ; `Doc/features/agent-tools.md` ; `Doc/developers/public-api.md` ; journaux `Doc/formation/recall-lab-*.md` et JSON de résultats ; `audit-ia/evidence/npm-test.log`, `npm-test-coverage.log`.

## 9.10 Résumé factuel

- **Recall Lab est un instrument d'évaluation, pas une fonctionnalité de production** : il n'entre jamais dans le chemin d'une réponse ; il exécute la vraie récupération EventBase en dry-run, Agent Mode et StoryArc forcés off, sans écriture ni extraction, et n'envoie que les embeddings de requête (`src/features/recall-lab/recall-lab-runner.js:17-20`, `:45-54`). Ses métriques sont déterministes : recall@K/all, micro/macro, MRR, nDCG, complétude, contamination, fausse supersession, taille du bloc, causes, A/B et deux extractions par empreinte (`src/features/recall-lab/recall-lab-core.js:405-500`, `:574-601` ; `src/features/recall-lab/recall-lab-match-core.js:1-27`). **Confirmé.**
- **Il n'y a pas de juge LLM dans Recall Lab** ; les micro-évaluations de génération qui en utilisaient un sont des expériences séparées, limitées et non reproductibles depuis le dépôt (`Doc/formation/recall-lab-generation-results-2026-12-20.json:296-308` ; `Doc/formation/recall-lab-generation-2026-12-20.md:26-31`). **Confirmé / non vérifié pour les résultats.**
- **Les fichiers `recall-lab-*.json` de la racine sont les datasets, pas les rapports** : 42/38/38/24/12 questions, aucun label `stale`, tous en v1/k=10 ; le pilote porte sur 166 événements, les autres sur 89 (`recall-lab-sam-ashina*.json:1-7` ; recomptage par script). Les résultats historiques restent fragiles : 14 runs sans snapshot, baseline A instable, harnais du protocole non commité, `gap 2` très contaminant, dédup 0,92 non démontrée (`README.md:352-370` ; `Doc/formation/recall-lab-protocol-2026-12-20.md:3-100`). **Confirmé / documenté, non rejoué.**
- **Les diagnostics sont riches mais partiellement destructifs** : 4 pages, contrôles réels de backend, collections de test nettoyées, production tests optionnels facturables, rapport copiable expurgé ; certains noms surpromettent (Provider Connectivity) et des modules restent hors plancher de couverture (`src/features/diagnostics/diagnostics-runner.js:85-160` ; `src/features/diagnostics/infrastructure-checks.js:568-583` ; `audit-ia/evidence/npm-test-coverage.log:8557-8567`). **Confirmé.**
- **Vrais garde-fous, mais dispersion des données** : confirmations pour les actions coûteuses/destructives, interrupteur général, sauvegardes locales, import avec rollback, consentement par groupe de l'API, outils Agent en lecture seule, reçu sans écriture ; toutefois exports, sauvegardes locales, rapports Recall Lab et journaux `trace`/`raw_llm` contiennent du texte de chat ou des réglages complets que l'expurgation par nom de clé ne neutralise pas (`src/shared/lab-report.js:151-176` ; `README.md:374` ; `src/sillytavern/log.js:42-64`). **Confirmé** pour les mécanismes, **inféré** pour l'évaluation du risque, sous réserve des écarts de 9.9.
- **La CI et la suite sont solides pour le code simulé** (48 planchers, 7 719 tests, contrats documentaires) mais **ne valident pas l'hôte réel, un vrai fournisseur ni l'e2e** ; les tests ciblés recoupés ici (142 tests Recall Lab + 39 tests reçu/récap/baguette, plus la suite complète) confirment les comportements décrits, pas la qualité des souvenirs. **Confirmé / non vérifié pour l'hôte réel.**


---

<a id="ch-10"></a>

# 10. Données et modèle Merise

> **Avertissement de méthode.** Le MCD et le MLD ci-dessous sont une **reconstruction conceptuelle** du domaine de VectTauri. Le stockage réel n'est pas une base relationnelle : il combine des objets JSON dans `settings.json` (`extension_settings.vecttauri`), des champs de `chatMetadata`, des points Qdrant ou Vectra, des métadonnées de chunks dans le KV de TauriTavern, et les fichiers de lorebooks de l'hôte. Les cardinalités et les clés du MCD/MLD expriment donc des règles de lecture et de cohérence observées dans le code ; elles ne sont pas des contraintes SQL imposées par un SGBD. Les diagrammes se lisent avec les sources `.mmd` citées et les preuves `src/...:LIGNE`.

## 10.0 Index des diagrammes Merise

| Diagramme | Source `.mmd` | Rendu | Rôle |
|---|---|---|---|
| MCD 1/2 — mémoire, récit, profils | [`merise-mcd-memoire-et-recit.mmd`](audit-ia/diagrams/merise-mcd-memoire-et-recit.mmd) | [SVG](audit-ia/diagrams/merise-mcd-memoire-et-recit.svg) · [PNG](audit-ia/diagrams/merise-mcd-memoire-et-recit.png) | Entités et associations de la mémoire événementielle |
| MCD 2/2 — LoreBase et lore vivant | [`merise-mcd-lorebase-et-lore-vivant.mmd`](audit-ia/diagrams/merise-mcd-lorebase-et-lore-vivant.mmd) | [SVG](audit-ia/diagrams/merise-mcd-lorebase-et-lore-vivant.svg) · [PNG](audit-ia/diagrams/merise-mcd-lorebase-et-lore-vivant.png) | Entités et associations des lorebooks et de LoreBase |
| MLD 1/2 — tables mémoire | [`merise-mld-memoire.mmd`](audit-ia/diagrams/merise-mld-memoire.mmd) | [SVG](audit-ia/diagrams/merise-mld-memoire.svg) · [PNG](audit-ia/diagrams/merise-mld-memoire.png) | Tables, clés et références de la partie mémoire |
| MLD 2/2 — tables LoreBase | [`merise-mld-lorebase.mmd`](audit-ia/diagrams/merise-mld-lorebase.mmd) | [SVG](audit-ia/diagrams/merise-mld-lorebase.svg) · [PNG](audit-ia/diagrams/merise-mld-lorebase.png) | Tables, clés et références de la partie LoreBase |
| Vues dérivées | [`merise-vues-derivees.mmd`](audit-ia/diagrams/merise-vues-derivees.mmd) | [SVG](audit-ia/diagrams/merise-vues-derivees.svg) · [PNG](audit-ia/diagrams/merise-vues-derivees.png) | Concepts reconstruits, non persistés |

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

![MCD 1/2 — mémoire, récit et profils](audit-ia/diagrams/merise-mcd-memoire-et-recit.svg)

*Source : [`merise-mcd-memoire-et-recit.mmd`](audit-ia/diagrams/merise-mcd-memoire-et-recit.mmd) — rendu : [PNG](audit-ia/diagrams/merise-mcd-memoire-et-recit.png).*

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

![MCD 2/2 — LoreBase et lore vivant](audit-ia/diagrams/merise-mcd-lorebase-et-lore-vivant.svg)

*Source : [`merise-mcd-lorebase-et-lore-vivant.mmd`](audit-ia/diagrams/merise-mcd-lorebase-et-lore-vivant.mmd) — rendu : [PNG](audit-ia/diagrams/merise-mcd-lorebase-et-lore-vivant.png).*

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

![Vues dérivées — concepts reconstruits](audit-ia/diagrams/merise-vues-derivees.svg)

*Source : [`merise-vues-derivees.mmd`](audit-ia/diagrams/merise-vues-derivees.mmd) — rendu : [PNG](audit-ia/diagrams/merise-vues-derivees.png).*

- `V_PersonnageCité`, `V_Lieu`, `V_Objet`, `V_Concept` sont reconstruits à partir des listes du payload d'événement (`characters`, `informed_characters`, `locations`, `items`, `concepts`, `keywords`) (`src/features/eventbase/eventbase-schema.js:341-367`). Les noms ne sont pas normalisés et peuvent être fusionnés par `storyEntityMerges` (`src/features/collections/collection-metadata.js:35-41`).
- `V_FilNarratif` est reconstruit depuis les liens `story_links` (type, `thread`, `event_id` de la cible) et l'ordre des événements (`src/features/eventbase/story-arc-links-core.js:1-13`, `:440-465`). Aucune table de fils n'existe.
- `V_AppelLLM` et `V_Recherche` sont des vues de session, pas des données persistées : la trace de récupération est explicitement en mémoire (`src/shared/retrieval-trace.js:1-14`) et les rapports d'appels LLM sont émis à chaud (`src/features/llm-provider/llm-call-report.js:1-56`).
- Entity-Lore et Living Lore produisent des données **persistées mais dérivées** : leur cycle de vie dépend d'un run, d'un modèle et de preuves (événements cités) ; elles ne remplacent jamais les événements canoniques.

## 10.3 MLD — modèle logique de données

### 10.3.1 MLD 1/2 — tables mémoire

![MLD 1/2 — tables mémoire](audit-ia/diagrams/merise-mld-memoire.svg)

*Source : [`merise-mld-memoire.mmd`](audit-ia/diagrams/merise-mld-memoire.mmd) — rendu : [PNG](audit-ia/diagrams/merise-mld-memoire.png).*

Clés et références principales :

- `COMPTE(handle)` ; `PERSONA(handle)` avec `compte_handle`→`COMPTE` ; `COLLECTION(registry_key)` avec `creator_handle`→`PERSONA` ; `CHAT(chat_uuid)` ; `PERSONNAGE(avatar)`.
- `CURSEUR_EXTRACTION(registry_key)` est en 1:1 avec `COLLECTION` ; `EVENEMENT(event_id)` porte `point_hash` (clé alternative du point) et `registry_key`→`COLLECTION`.
- `LIEN_NARRATIF(event_source_id, event_cible_id)` : clé composite, deux références vers `EVENEMENT` ; c'est la projection du champ JSON `story_links`.
- `ETAT_NARRATIF(chat_uuid)` en 1:1 avec `CHAT` ; le contenu de `rebuild_draft` et des ancres reste JSON.
- Les relations pointillées `CHAT — COLLECTION`, `PERSONNAGE — COLLECTION` et `CHAT — PERSONNAGE` correspondent à des listes JSON ou à l'hôte ; elles ne sont pas matérialisées par des clés étrangères en base.

Le MLD conserve volontairement les listes JSON : `extracted_windows`, `unfinished_windows`, `keywords`, `characters`, `informed_characters`, `locations`, `items`, `concepts`, `open_threads`, `resolved_threads`. Les éclater en tables de jointure serait une normalisation supplémentaire, pas une fidélité au stockage. Les identifiants des chats et collections sont réellement natifs : l'UUID du chat vient de `chat_metadata.integrity` (repli sur l'identifiant de fichier) (`src/shared/collection-ids.js:339-355`) ; la collection est identifiée par `backend:id` (`src/shared/collection-ids.js:449-457`).

### 10.3.2 MLD 2/2 — tables LoreBase et lore vivant

![MLD 2/2 — tables LoreBase et lore vivant](audit-ia/diagrams/merise-mld-lorebase.svg)

*Source : [`merise-mld-lorebase.mmd`](audit-ia/diagrams/merise-mld-lorebase.mmd) — rendu : [PNG](audit-ia/diagrams/merise-mld-lorebase.png).*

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

Les diagrammes Merise sont dans `audit-ia/diagrams/` et partagent la validation Mermaid 11.12.2 décrite dans la section 03 et dans [`audit-ia/diagrams/README.md`](audit-ia/diagrams/README.md). Les sources `.mmd` sont la référence ; les SVG et PNG sont des rendus. Les preuves de code sont citées au fil du texte ; les deux sections se lisent ensemble : la section 03 explique le flux et les composants, la présente section explique ce qui est stocké, dérivé ou seulement transitoire.


---

<a id="ch-11"></a>

# 11. Synthèse, limites et recommandations

## 11.1 Bilan général

### 11.1.1 Ce que VectTauri est vraiment

VectTauri est une **couche d'orchestration de mémoire** pour TauriTavern / SillyTavern. Il ne fournit aucun modèle, ne modifie pas les poids d'un modèle et ne remplace pas le générateur de l'hôte. Il intervient à deux endroits :

- **en amont de la génération**, pour transformer la conversation en événements, enrichir le lorebook et entretenir une mémoire ;
- **au moment de la réponse**, pour retrouver, classer, budgéter et injecter les informations utiles.

Le travail d'IA se répartit ainsi :

| Famille | Ce que fait VectTauri | Nature |
|---|---|---|
| Extraction | Un LLM lit des fenêtres et produit des événements JSON | Génération structurée |
| Représentation | Un modèle d'embedding transforme textes et requêtes en vecteurs | Apprentissage représentationnel |
| Recherche | Similarité dense, BM25, fusion RRF, sparse vectors, filtres | Recherche d'information |
| Classement | Formule pondérée, diversité par type, déduplication, re-rank natif optionnel | Heuristiques + statistiques |
| Planification | Agent Mode écrit des requêtes complémentaires | LLM planificateur |
| Routage | StoryArc classe le message et oriente vers une lecture chronologique | LLM routeur |
| Lore | Jev note les entrées ; le modèle LoreBase choisit ou rédige ; Living Lore corrige | LLM de décision / génération |
| Synthèse | Story State écrit une note de situation | LLM de synthèse |
| Évaluation | Recall Lab mesure la récupération ; le banc LoreBase juge des scènes | Statistiques + LLM-as-a-judge |

Aucune de ces briques n'est nouvelle isolément. L'originalité de VectTauri est de les **assembler dans une chaîne cohérente**, avec des formats stables, des budgets, des reprises, des traces et une interface de contrôle.

### 11.1.2 Les idées fortes

1. **Mémoire atomique plutôt que résumé glissant.** L'événement structuré est une excellente unité : il préserve qui, quoi, où, quand, la cause et la conséquence, tout en restant assez petit pour être injecté. Il permet aussi de comparer les événements entre eux (supersession, état, présence).
2. **Deux signaux de recherche, pas un.** Le couple embedding + BM25 couvre le sens et l'exactitude lexicale. La fusion RRF puis le re-rank multi-critères constituent une réponse pragmatique aux limites d'une recherche purement vectorielle.
3. **La mémoire est un système, pas un appel.** Fenêtrage, reprise, empreintes, journal de lecture, auto-sync, idempotence, suppressions, imports : l'essentiel du code sert à rendre la mémoire **fiable dans le temps**, pas seulement à appeler un modèle.
4. **Séparer les rôles du lore.** Choisir (LoreBase), écrire (Entity-Lore), corriger (Living Lore), relier (StoryArc) et afficher (Reply Lore) sont des responsabilités distinctes. Cette séparation évite qu'un même appel LLM fasse tout et rend chaque étape testable.
5. **Sobriété par défaut.** Les fonctions les plus coûteuses ou les plus intrusives sont désactivées par défaut. L'utilisateur peut adopter la mémoire par étapes.
6. **Observabilité.** Last retrieval, « Where were we? », sources des souvenirs, reçu mémoire, diagnostic de contexte, compteurs d'appels et Recall Lab font partie du produit. C'est un différenciateur de confiance.

### 11.1.3 Niveau de maturité

Le socle est **mature sur le plan du génie logiciel** : tests nombreux, contrôles d'imports, découpage modulaire, gestion d'erreurs, versionnement des réglages, CI. Il est **moins mature sur le plan de la preuve de valeur** : l'effet réel sur la qualité des réponses RP n'est pas établi par une évaluation de bout en bout reproductible. C'est un décalage classique entre « le système fonctionne selon les spécifications » et « le système améliore ce que produit le modèle ».

## 11.2 Forces détaillées

| Force | Preuve / section | Portée |
|---|---|---|
| Chaîne de récupération sophistiquée | 6.1, 6.2, 7.3, 7.4 | Dense + BM25 + RRF + re-rank + filtres + diversité |
| Ingénierie de la fiabilité | 5.3, 6.3, 7.5 | Délais, files, reprises, disjoncteur, annulation, replis |
| Traçabilité | 6.16, 9.3 | Trace de récupération, sources, reçu, diagnostics |
| Outils d'évaluation | 9.2, 8.4.8 | Recall Lab, banc LoreBase, protocoles historiques |
| Séparation des rôles du lore | 8.1, 8.4 à 8.8 | Sélection, écriture, correction, liens |
| Attention à la sécurité des blocs | 2.12, 9.6 | Neutralisation des macros/balises, clés hors réglages |
| Couverture de tests | 1.2, 9.8 | 7 719 tests, 48 planchers, CI |
| Documentation de fond | README et `Doc/` | Très détaillée, avec réserves signalées en 11.4 |

## 11.3 Limites et risques

### 11.3.1 Limites de preuve

| Limite | Constat | Effet |
|---|---|---|
| Pas d'évaluation de bout en bout | Recall Lab mesure la récupération ; pas de mesure de la génération RP avec/sans mémoire, ni de l'extraction sur de vraies campagnes dans cet audit | Impossible d'affirmer que la mémoire améliore les réponses |
| Jeux étroits et historique | 14 rapports historiques, majoritairement sur une collection d'environ 89 événements ; baseline A instable ; pas de snapshot complet pour les anciens runs | Les scores ne sont pas comparables entre tous les runs |
| Harnais et rapports hors dépôt | Les 14 rapports historiques sont absents du dépôt et le harnais du protocole n'est pas versionné | Reproduction difficile |
| Juge LLM non indépendant | Banc LoreBase jugé par le modèle LoreBase ; labels subjectifs | Biais de confirmation possible |
| Tests simulés | Les tests valident des hôtes/backends simulés ; aucun LLM, Qdrant ou TauriTavern réel | La qualité réelle, la latence et les formats de fournisseurs restent à confirmer |
| Vérification hôte partielle | Contrôles d'imports d'hôte ignorés sans `ST_ROOT` ; e2e non exécuté | Compatibilité runtime non entièrement vérifiée |

### 11.3.2 Limites techniques et produit

| Limite | Détail | Où c'est traité |
|---|---|---|
| La qualité de l'extraction dépend fortement du modèle | Pas de schéma JSON imposé ; prompt et parseur tolérents ; événements perdus si sortie illisible ou fenêtre expirée | 5.7 |
| Le budget de contexte est une heuristique | 3 octets par token, minima protégés, priorités ; pas de validation sur TauriTavern réel | 6.19, 4.4 |
| Le re-rank n'est pas sémantique fin | C'est une formule ; il ne comprend pas la question comme un cross-encoder | 2.6, 6.6 |
| Qdrant requis pour l'essentiel des fonctions avancées | Agent Mode, StoryArc, LoreBase, Entity-Lore (par ricochet) et Living Lore ; Standard garde une recherche lexicale limitée | 7.3, 8 |
| Coût et latence croissent avec la mémoire | Auto-sync par tours de 2 messages, embeddings, liens, lore ; pas de benchmark de charge réel | 5.7, 7.6, 9.7 |
| Complexité de configuration | Beaucoup de réglages interdépendants ; les budgets de scène/profil actifs par défaut déclenchent un finalize perçu comme optionnel | 6.18, 6.19 |
| Dépendance à l'hôte et aux fournisseurs | Certains paramètres (`response_format`, reasoning, températures) varient ; comportements d'hôte non garantis | 7.5, 5.7 |
| Pas de graphe relationnel structuré | Les relations se lisent à partir des champs d'événements et d'index calculés | 5.5.4 |
| Ghosting risqué si la mémoire est pauvre | Retirer les messages lus peut appauvrir le contexte si l'extraction a manqué un détail | 6.12 |
| Injection de prompt | Les textes de chat et de lore sont des entrées non fiables ; la protection actuelle est de formatage, pas de sémantique | 2.12, 5.7, 9.6 |

### 11.3.3 Risques de sécurité et de confidentialité

- **Données envoyées aux fournisseurs.** Les fenêtres de chat, les requêtes d'embedding, les scènes et les entrées de lore peuvent quitter la machine. Le choix local (Ollama, vLLM, etc.) réduit ce risque, mais Qdrant distant, Jev et les fournisseurs cloud l'augmentent.
- **Contenu sensible dans les exports et journaux.** Les rapports Recall Lab, exports de collections et journaux de trace/raw LLM peuvent contenir du texte de RP ou des réglages complets. Le masquage des clés est correct ; la redaction du contenu ne l'est pas.
- **Clés API.** Le shim conserve une copie locale de certaines clés pour les appels WebView. C'est un choix nécessaire au fonctionnement, documenté, mais qui élargit la surface par rapport à un stockage exclusivement côté serveur.
- **Injection de prompt.** Les événements injectés sont nettoyés pour ne pas casser les balises ; les instructions contenues dans un chat, un lorebook importé ou une entrée vivante ne sont pas filtrées. Un modèle peut suivre une instruction malveillante. Les outils agent sont en lecture seule, ce qui limite les dégâts, mais ne les supprime pas.

## 11.4 Écarts et nuances documentaires à corriger

Le détail figure dans les sections 5.7.1, 6.18, 7.8, 8.12, 9.9, 7.2.1, 9.6.2, 9.6.3, 2.12 et dans la matrice de vérification. Les points les plus utiles à corriger en priorité sont :

| # | Documentation / interface | Réalité vérifiée | Effet |
|---|---|---|---|
| 1 | Query Tester : « Nothing is sent. » (Action, Diagnostics) | Envoie des requêtes d'embedding et, si activés, des appels Agent Mode/StoryArc ; ne rejoue pas profils, budget de scène ni finalize | Promesse de coût et de confidentialité trompeuse |
| 2 | Mémoire consciente : « aucun appel modèle en plus » | Option **Show stored events to the extractor** : aucun LLM d'extraction en plus, mais des embeddings de requête par fenêtre (jusqu'à 4, hors cache et texte vide) ; désactivée par défaut | Sous-estimation du coût |
| 3 | Qdrant : RRF « en un seul appel » | Le RRF est natif, mais une lecture dense parallèle est faite pour le cosinus ; le re-rank natif ajoute une recherche de seuil | Attente de latence et de coût |
| 4 | Hedge et file d'embeddings présentés largement | Limités aux insertions d'embeddings, pas aux requêtes ; vLLM/Custom sont tantôt « locaux », tantôt limités | Compréhension des performances |
| 5 | `eventBase.search()` présenté comme la recherche d'une réponse | Refusé hors Qdrant ; la doc développeur le précise, le README moins | Intégration d'extensions |
| 6 | Rapports Recall Lab cités | Les 14 rapports historiques sont absents du dépôt ; le harnais du protocole n'est pas versionné | Reproductibilité |
| 7 | Budgets « partagé » et « adaptatif » facultatifs | Le profil automatique et le budget de scène, actifs par défaut, déclenchent le finalize | Comportement par défaut mal compris |
| 8 | `state_basis` associé surtout à Character state hints | Demandé dès que `state_hints` **ou** `character_evolution` (actif par défaut) **ou** `sensory_memory` est actif | Attente sur le prompt |
| 9 | Testeur LoreBase « chaque réponse de la session » | Seuls les 20 derniers rapports de la session, tous chats confondus, sont conservés ; l'affichage filtre le chat courant | Observation |
| 10 | Living Lore : seuls les passages faux changent ; « retire les mises à jour » | Peut aussi ajouter un fait durable manquant ; les mises à jour retirées restent dans l'historique marquées | Compréhension de l'historique |
| 11 | « Query Tester » et `/vf-search` affichent « ce qu'EventBase injecterait » | L'aperçu n'applique ni profil mémoire, ni budget de scène, ni finalize, d'où un écart possible avec le bloc réellement injecté | Réglages |
| 12 | `Suppress all warnings` : « un rechargement les oublie » | La variable `public_api_write_questions_suppressed` est persistée dans les réglages | Attente de sécurité |
| 13 | `transformers` avec Qdrant | Échoue (501) ; fonctionne sur Standard | Installation |
| 14 | Fournisseurs d'embedding : liste README | Huit identifiants internes ; `llamacpp`, `koboldcpp`, `custom` passent par des profils ; `electronhub` est un héritage | Compréhension de la configurabilité |
| 15 | Exports et rapports | Contiennent du texte de RP / des réglages complets ; l'expurgation par clé ne les neutralise pas | Confidentialité |
| 16 | Prompt « aucun filtrage d'injection » | Aucun filtre sémantique ; seul le formatage des blocs mémoire est neutralisé | Sécurité |
| 17 | « Huit options » de continuité actives et « chaque ligne représente une paire » | Neuf interrupteurs sont actifs par défaut (`src/index.js:396-409`) et la migration de première mise à jour ne couvre que quatre paires (`src/index.js:843-846`), pas « Quote exact words » seule | Décompte et migration mal expliqués |

> **Recommandation transverse.** Ajouter des tests de vérité documentaire sur les promesses à fort impact (coût, réseau, portée des fonctions, limites de backend), pas seulement sur la présence de titres ou de constantes. Le contrat actuel `tests/docs-truth.test.js` est utile mais vérifie surtout que les phrases attendues existent.

## 11.5 Recommandations priorisées

| ID | Recommandation | Pourquoi | Effort | Priorité |
|---|---|---|---|---|
| **R1** | Construire et versionner une évaluation de bout en bout : labels d'extraction, questions de récupération, jugements de génération RP avec/sans mémoire ; exécuter sur une copie réelle de chat, avec TauriTavern/Qdrant et au moins deux fournisseurs | Sans cela, la valeur réelle et les régressions de qualité ne sont pas mesurables | L | **P0** |
| **R2** | Unifier le coût : compter embeddings, appels Agent Mode/StoryArc, liens et réessais ; exposer une estimation par tour et par session ; intégrer les embeddings au ledger de dépenses | Le coût actuel est partiel et le suivi s'arrête aux appels de génération | M | **P1** |
| **R3** | Renforcer l'extraction : schéma JSON optionnel/structuré, validation plus stricte, réessais ciblés, télémétrie des échecs et des fenêtres vides | La qualité de la mémoire dépend de l'extraction ; le format n'est aujourd'hui imposé que par le prompt | M | **P1** |
| **R4** | Rendre les diagnostics fidèles : soit faire rejouer par le Query Tester le profil, le budget de scène et le finalize, soit dire clairement qu'il ne montre que la pré-sélection et qu'il peut appeler le réseau | Évite les réglages fondés sur un aperçu différent du bloc réel | M | **P1** |
| **R5** | Sécurité et confidentialité : documenter les flux par fonctionnalité, expurger les exports/rapports/journaux de contenu, tester les injections de prompt simples, clarifier la conservation des clés WebView | Les données RP sont sensibles et les surfaces de sortie sont nombreuses | M | **P1** |
| **R6** | Mettre à jour la documentation et les libellés de l'interface sur les points du tableau 11.4 ; étendre les tests de vérité documentaire | La confiance dans un système complexe repose sur des promesses exactes | S | **P1** |
| **R7** | Rendre visible le budget par défaut : afficher que le profil automatique et le budget de scène imposent un plafond et un finalize, même quand les interrupteurs partagé/adaptatif sont off | Le comportement perçu comme « optionnel » ne l'est pas | S-M | **P2** |
| **R8** | Simplifier le parcours de configuration en étendant le Try-it preset existant en presets cohérents (minimal, recommandé, maximal), avec matrice des dépendances (Qdrant, modèle d'embedding, Jev) et diagnostic « pourquoi ce souvenir / pourquoi rien » | La richesse des réglages devient une barrière à l'adoption | M | **P2** |
| **R9** | Mesurer les performances et la charge : latence de retrieval, auto-sync, pics Agent Mode, coût mémoire, sur un vrai Qdrant et un vrai hôte | Aucune mesure de charge réelle n'existe dans cet audit | M | **P2** |
| **R10** | Rendre le banc LoreBase plus indépendant : juge différent du modèle évalué, échantillons plus larges, accord inter-juges, publication des scènes | Le juge actuel partage les biais du modèle évalué | S-M | **P2** |
| **R11** | Tester le chemin Standard en priorité si Qdrant reste optionnel ; documenter honnêtement la différence de rappel lexical | Une partie des utilisateurs restera sur Standard | M | **P2** |
| **R12** | Maintenir un journal d'audit par version majeure, avec les chiffres de tests et de coûts, à partir de cette matrice de preuves | Évite la dérive documentaire et facilite les comparaisons | S | **P2** |

## 11.6 Feuille de route proposée

**Court terme (2 à 4 semaines)**

- Versionner le harnais Recall Lab et les rapports historiques, ou indiquer clairement comment les régénérer.
- Corriger les libellés « Nothing is sent » et le comportement du Query Tester.
- Documenter le coût réel de la mémoire consciente et les exclusions de l'estimateur.
- Corriger les écarts de documentation à fort impact (tableau 11.4).
- Ajouter un test de non-régression sur le finalize par défaut.

**Moyen terme (1 à 3 mois)**

- Évaluation de bout en bout (R1), comptabilité complète des coûts (R2), extraction plus robuste (R3).
- Audit de sécurité ciblé sur l'injection de prompt et les exports.
- Mesures de latence et de charge (R9).

**Continu**

- Mettre à jour la matrice de preuves et les journaux à chaque version majeure.
- Rejouer les tests ciblés et la suite complète.
- Tenir la liste des écarts documentaires à jour ; ne pas laisser le README précéder le code.

## 11.7 Conclusion

VectTauri est un projet **techniquement sérieux et conceptuellement riche**. Il illustre bien ce que devient le RAG lorsqu'on le pousse au-delà d'un simple « cherche et colle » : une mémoire structurée, des signaux de recherche multiples, des budgets, de la traçabilité, des fonctions de lore et des outils de mesure. L'audit n'a pas trouvé de faiblesse architecturale majeure ; il a trouvé un déséquilibre entre **la maturité du code** et **la maturité de la preuve de valeur**, ainsi qu'une documentation qui survend parfois des comportements utiles mais plus limités qu'annoncé.

La priorité n'est donc pas d'ajouter une nouvelle technique d'IA. C'est de :

1. **mesurer** ce que la mémoire apporte réellement, sur de vraies parties et de vrais modèles ;
2. **rendre les coûts et les comportements par défaut lisibles** ;
3. **sécuriser et documenter** les flux de données et les limites ;
4. **consolider** ce qui existe déjà, dont la qualité d'ingénierie est l'un des principaux atouts.

Si ces quatre axes sont traités, VectTauri pourra passer du statut de **système impressionnant bien testé** à celui de **système dont on peut démontrer l'efficacité**, ce qui est le vrai critère pour une mémoire d'IA.


---

<a id="ch-12"></a>

# 12. Vérification contradictoire

> **Audit IA de VectTauri** — commit `301c129eba4b7ec2678a8035170ed4ab19150fa3` — contrôles du 2027-01-02 : phase 1 de 19:11 à 19:26, phase 2 de 19:39 à 19:52 (Europe/Paris).
> **Statut** : **phase 2 terminée**. La tâche `task-8` est marquée **complete** sur le tableau partagé. Ce rapport couvre la phase 1 (sections 01, 02, 04, 07, 13 et diagrammes C4) et la phase 2 (sections 03, 10, 11, cohérence d'ensemble, vérifications 12b/12c/12d et suivi des corrections).
> **Convention de lecture** : les tableaux A–F du §12.2 conservent les constats de phase 1 comme trace ; l'état final, les points résiduels et les contrôles de 03/10/11 sont aux §12.7–12.8. Les renvois de section utilisent la numérotation finale (`3.x`, `6.x`, `7.x`, `9.x`, `10.x`, `11.x`).

## 12.0 Versions contrôlées et méthode

### 12.0.1 Empreintes finales

Empreintes relevées le 2 janvier 2027 à 19:52 (Europe/Paris), après application des corrections de phase 2 et intégration des annexes 12b, 12c et 12d. **Toute modification postérieure invalide ces empreintes.**

| Fichier | Lignes | mtime | SHA-256 (12 premiers) |
|---|---:|---|---|
| `00-cover.md` | 15 | 19:37 | `51b0e5206f15` |
| `00-resume-executif.md` | 77 | 19:41 | `6b99bde39059` |
| `01-cadre-et-methode.md` | 152 | 19:48 | `1f2f31ab8080` |
| `02-concepts-ia.md` | 498 | 19:46 | `dbde2850367b` |
| `03-architecture-et-diagrammes.md` | 339 | 19:49 | `b9ee08078ceb` |
| `04-ordre-execution.md` | 255 | 19:50 | `f02df1191540` |
| `05-eventbase-extraction.md` | 615 | 19:37 | `f7a6aa69ed7b` |
| `06-eventbase-retrieval-injection.md` | 431 | 19:51 | `5321e9828a66` |
| `07-embeddings-vectoriel-llm.md` | 457 | 19:50 | `eadff6871d19` |
| `08-lore-narration.md` | 459 | 19:40 | `46df66d0b9fc` |
| `09-plateforme-ops-evaluation.md` | 466 | 19:49 | `3532c1e54c85` |
| `10-donnees-merise.md` | 277 | 19:46 | `c6d8835ea296` |
| `11-synthese-recommandations.md` | 165 | 19:46 | `29c3b6d23d76` |
| `13-glossaire-index.md` | 260 | 19:38 | `53dd33a6f8ef` |
| `12b-verification-sections.md` | 181 | 19:28 | `d4ec9afab34e` |
| `12c-verification-sections.md` | 174 | 19:27 | `b55fff2db0dd` |
| `12d-verification-coherence.md` | 277 | 19:32 | `75d6b7a8de1e` |

**Diagrammes.** `audit-ia/diagrams/` contient **21 sources `.mmd` et leurs 21 rendus `.svg` et 21 `.png`**, plus le `README.md` de validation ; leurs liens depuis 03 et 10 sont valides. Les C4 sont publiés en flowcharts Mermaid (la syntaxe C4 native n'étant pas exploitable en rendu) ; les quatre sources natives sont conservées dans `diagrams/native-c4/` et ont été corrigées pendant la phase 2. Les fichiers `.mmd` des C4 courants, de la chaîne IA et des quatre vues niveau 3 ont été modifiés après la phase 1 (ghosting, attribution de `onExtractionRun`) ; les constats F3, F4 et F6 sont donc résolus (§12.8.4).

Les constats des tableaux A–F du §12.2 se rapportent aux versions de phase 1 (empreintes et lignes de l'époque) ; le suivi de leur correction et les versions finales sont aux §12.7–12.8.

### 12.0.2 Méthode

- **Lecture du code, pas du README.** Chaque affirmation structurante retenue a été rattachée à un fichier réel et, pour l'essentiel, à des lignes ouvertes. En phase 1, le contrôle automatique (existence du fichier, borne supérieure de la plage) a trouvé un chemin faux, trois plages hors limites (`index.js:1-7`, `memory-tiers.js:65-95`, `eventbase-reply.js:187-316`) et deux références décalées (`04:78` → `index.js:583-585` ; `04:21` → `initSteps 721-1047`). En phase 2, ces points sont tous corrigés, ainsi que les micro-plages de ±1 ligne ; `node audit-ia/outils/verifier-references.mjs` (19:51) renvoie `refs=2290 problems=0`. Le seul signal de notre scan est le raccourci `06 index.js:605-607`, qui désigne `src/index.js`.
- **Tests.** Rejeu propre en phase 1 des 10 fichiers de tests cités par 07 (`npx vitest run`) : **10 fichiers passés, 431 tests passés, 0 échec, code de sortie 0**. Les annexes rapportent les rejeux de leurs auteurs : 12b a rejoué 25 fichiers de 05 (423 tests) et les 10 fichiers de 07 (431) ; 12c a rejoué 26 fichiers de 06 (759), les 47 fichiers de 08 (1 791), les 7+3 fichiers de 09 (142 + 39) et la suite complète (412 fichiers, 7 719 passés + 6 ignorés). Ces derniers rejeux n'ont pas été refaits par le relecteur; le journal `audit-ia/evidence/npm-test.log` (19:03, exit 0) et le journal de couverture (lignes 90,13 %, branches 83,62 %, fonctions 93,15 %, instructions 89,07 % ; 48 planchers ; 10 modules non gatés) confirment les chiffres de la suite.
- **Environnement.** Vérifié : Node `v26.15.1`, npm `11.21.3`, Linux, `ST_ROOT` non défini. `git status --short` ne montre **aucune modification de fichier suivi** (source, tests, config) pendant les deux passes ; seuls des répertoires/fichiers non suivis du chantier d'audit et les livrables de rapport sont apparus.
- **Recherches ciblées.** `hnsw` absent de `src/`, `index.js`, `tests/` et `Doc/technical/` ; `chiffr`/`encrypt` absent de `builtin-credentials.js`, `builtin-store.js`, `api-key-boxes.js` et `api-keys.js` ; les noms de fonctions cités vérifiés par `grep`.
- **Phase 2 — structure, renvois et annexes.** Numérotation vérifiée : 03 (`# 3.`, 3.0–3.7), 07 (`# 7.`, 7.1–7.10 avec `7.10 Résumé factuel`), 10 (`# 10.`, 10.0–10.7), 11 (`# 11.`, 11.1–11.7). Contrôle automatique de tous les liens Markdown des sections 00–13 et 12b–12d : **0 lien mort**. Comptage des diagrammes : 21 `.mmd`, 21 `.svg`, 21 `.png`, et `diagrams/README.md` présent. Les renvois pointés de 11 vers les sous-sections existent (48 jetons testés, 0 manquant). Lecture de 12b, 12c et 12d et vérification ponctuelle de chaque point (synthèse au §12.8).
- **Application des corrections.** Suivi de 12.1, des P1 de 12b et 12c et des B1–B3/I1–I16 de 12d : voir §12.8.1 à §12.8.4 ; corrections restantes au §12.7. Les renvois de section des tableaux A–F conservent la numérotation de phase 1 ; ceux du §12.8 suivent la numérotation finale.
- **Périmètre réel.** Les affirmations d'exécution relatives à un fournisseur réel, à Qdrant réel ou à l'hôte TauriTavern ne sont pas vérifiables ici (voir §12.6). Les conclusions « non vérifiées » sont signalées comme telles.

### 12.0.3 Synthèse finale

- **Socle chiffré : confirmé**, avec correction de périmètre en phase 2 : `src/` compte 449 fichiers JS (dont `src/index.js` et 4 fichiers vendor), `tests/` compte 417 fichiers JS dont 412 tests, 117 909 lignes au total dont 114 875 pour les 412 tests (12d-I11). Les chiffres 7 719/6, 411+1, 90,13 %, 48 planchers et 10 modules restent confirmés.
- **Corrections de phase 1 : appliquées** — inversion `qdrant_multitenancy` (07:181), validation de dimension (02 §2.2, 07 7.1), `rrfK` (07:156), découverte réseau (04:33), écouteurs OFF (04:38), Agent Mode/StoryArc (04:200-201), liste des fournisseurs (07:7.8 #15), chiffrement des clés (02 §2.12), StoryArc/Standard (13), références 01, 04 et 02 (chemins et plages), C4 (ghosting, `onExtractionRun`, brouillons natifs corrigés). Voir §12.8.1.
- **Corrections 12b/12c/12d** : P1 de 12b tous appliqués, y compris le libellé du bloc de raisonnement (07:304) et la phrase retry/hedge (07:431) ; P1 de 12c tous traités (le lot 438/619 de 09 est explicitement non vérifié) ; B1–B3, I1–I16 et C1–C5 de 12d traités, y compris les renvois de séquence de 03. Voir §12.8.2 à §12.8.4.
- **Sections 03, 10, 11** : relues en phase 2. 03 (numérotation 3.x, 21 diagrammes, liens valides, contenu C4 cohérent avec le code) et 10 (numérotation 10.x, cinq jeux Merise présents, correspondance de stockage recoupée sur échantillon) sont conformes ; 11 est cohérent avec 00/02/04/05/06/07/08/09 et ses 48 renvois pointés existent. Aucun écart factuel ni micro-écart de référence n'est resté ouvert ; les limites résiduelles sont au §12.7.
- **Écarts README** : R1–R10 restent valides et sont désormais tous portés par les sections (07:7.8 inclut la ligne fournisseurs ; la citation hedge a été restreinte à `README.md:416`). Les compteurs d'embeddings ne présentent pas d'écart ; la limite de dédoublonnage TauriTavern est déclarée dans le README et reste non vérifiée sur hôte réel.
- **Vérification non rejouée** : aucun fournisseur, Qdrant ou hôte réel ; les rendus/parsing Mermaid des 21 diagrammes sont attestés par l'auteur de 03 et le README des diagrammes, pas rejoués par le relecteur.

## 12.1 Corrections urgentes

> **Suivi (phase 2).** Les numéros de ligne de ce §12.1 sont ceux des versions de phase 1. À la clôture, **les corrections 1 à 12 sont toutes appliquées**, de même que les références associées (`memory-tiers.js:65-78` compris) et les micro-plages de ±1 ligne ; `node audit-ia/outils/verifier-references.mjs` renvoie 0 problème sur 2 290 références. Suivi détaillé au §12.8.1 ; limites résiduelles au §12.7.

1. **`02-concepts-ia.md:88`** — la formulation sur la validation de dimension est en tension avec 07 7.1 : « Le code vérifie la dimension des vecteurs et refuse… » → voir C3, texte proposé.
2. **`02-concepts-ia.md:415`** — chemin faux : `src/features/eventbase/eventbase-search-reuse.js` → `src/shared/eventbase-search-reuse.js`.
3. **`04-ordre-execution.md:33`** — « La découverte est attendue par l'étape de démarrage » est faux : l'étape d'init n'attend pas `runNetworkStartupWithRecordMigrations` (`src/index.js:964-973`, « Fire-and-forget »). Voir B2.
4. **`04-ordre-execution.md:200-201`** — le tableau des coûts dit qu'Agent Mode « remplace la recherche » (il s'ajoute à la pré-recherche) et que le routeur StoryArc peut être « suivi d'appels de liens » (il est suivi d'un pick de fils et d'une coupe de bloc ; les liens sont générés après les runs). Voir B10–B11.
5. **`04-ordre-execution.md:38`** — « les écouteurs sont sautés » : ils sont enregistrés et ne font rien tant que le switch est OFF. Voir B3.
6. **`07-embeddings-vectoriel-llm.md:181`** — inversion de `qdrant_multitenancy` : la collection partagée n'existe que lorsque l'option est **activée** (désactivée par défaut). Voir D4.
7. **`07-embeddings-vectoriel-llm.md:46`** — « aucune dimension validée côté client avant envoi » contredit 07 7.2.3 : le transport intégré contrôle la dimension stockée et l'homogénéité du lot (`builtin-qdrant.js:543-550, 855-867`). Voir D2.
8. **`07-embeddings-vectoriel-llm.md:156`** — « le `rrfK` client n'est pas envoyé » est vrai pour le transport intégré mais faux pour la voie plugin (`qdrant.js:1222-1226` envoie `rrfK` dans `hybridOptions`). Voir D3.
9. **`02-concepts-ia.md:441`** — « copie locale chiffrée » : aucun chiffrement n'apparaît dans le dépôt ; la copie est stockée dans le store d'extension (`builtin-credentials.js:14, 59-68`). Voir C12.
10. **`13-glossaire-index.md:139 et 141`** — « par défaut historique » (le défaut actuel est `qdrant`) et StoryArc « remplace la recherche ordinaire » (le routeur est ajouté ; la pré-recherche reste pour les tours ordinaires). Voir E5–E6.
11. **Références** — `01:30` (`index.js:1-7` → `1-4`), `02:237` (`memory-tiers.js:65-95` → `65-78`), `04:78` (`index.js:583-585` → `578-582`), `04:90` (`eventbase-reply.js:187-316` → `187-315`), `02:257` (`lignes 27-44` → `27-46`) ; voir §12.3.
12. **Diagrammes** — dans les brouillons `native-c4` : ghosting « non lus » → « déjà lus », et Story State attribué aux écouteurs ; dans le jeu courant : `HOOKS -->|onExtractionRun| SS` (C4 dérivés) et `SUM -->|placePromptBlock| HOST` pour le ghosting (C4 retrieval). Voir F2–F6.

## 12.2 Matrice des contrôles (phase 1, complétée par les contrôles finaux de 03/10/11)

Statuts : **Confirmé** = comportement lisible dans le code ; **À nuancer** = fond exact mais formulation ambiguë ou incomplète ; **Écart** = le texte contredit le code ou la référence ne pointe pas le contenu ; **Non vérifié** = exige un hôte, un fournisseur ou une mesure hors de portée.

Les tableaux **A–F** conservent les constats et les références de la **phase 1** comme trace de la revue ; les corrections qui y ont été apportées sont suivies au §12.8.1. Les tableaux **G–I** sont les contrôles de phase 2 sur les sections finales 03, 10 et 11.

### A. Cadre, chiffres et périmètre (01)

| # | Affirmation contrôlée | Preuve | Statut | Correction proposée |
|---|---|---|---|---|
| A1 | Commit, date, version, licence, manifeste, environnement | `git show -s --format='%H %ci'` → `301c129e`, `2027-01-01 23:38:32 +0100` ; `manifest.json` : `version 2.0.0`, `generate_interceptor vecttauri_rearrangeChat`, `js index.js` ; `package.json` : 2.0.0, `AGPL-3.0-only` ; Node v26.15.1, npm 11.21.3, `ST_ROOT` non défini | Confirmé | — |
| A2 | Volumétrie (326/79/26/13/4 + `src/index.js` = 449 ; 20 domaines ; 107 279 lignes hors vendor ; tests : 417 fichiers JS dont 412 tests ; 117 909 lignes au total dont 114 875 pour les 412 tests) | `find src -name '*.js'` = 449 ; `src/features` 326, `src/shared` 79, `src/sillytavern` 26, `src/app` 13, `src/vendor` 4, `src/index.js` 1 ; 20 répertoires de features ; 107 279 lignes hors `src/vendor/` ; `find tests -name '*.js'` = 417, `*.test.js` = 412 ; 117 909 lignes au total, 114 875 pour les seuls `*.test.js` | Confirmé (chiffres corrigés en phase 2, 12d-I11) | — (le libellé de phase 1 « 412 tests, 117 909 lignes » mêlait les deux périmètres ; 01 et ce rapport sont corrigés) |
| A3 | `npm test` : 411 fichiers + 1 ignoré, 7 719 tests + 6 ignorés, 2 avertissements ESLint, exit 0 ; contrôles hôtes ignorés | `audit-ia/evidence/npm-test.log:7-12` (2 warnings), `:41` et `:46` (skip host-imports/profile-request-signal, `ST_ROOT`), `:8063-8067` (résultats et duration), fin de log `EXIT_CODE=0` ; scripts dans `package.json` : `eslint .`, `knip`, `knip --production`, `check:duplicates`, `check:imports`, `check:profile-request-signal`, `vitest run` | Confirmé | — |
| A4 | Couverture : lignes 90,13 %, branches 83,62 %, fonctions 93,15 %, instructions 89,07 % ; 48 planchers ; 10 modules non gatés | `audit-ia/evidence/npm-test-coverage.log:8031` (table « All files »), `:8507` (445 fichiers, 48 modules critiques), `:8569` (OK 48 ; 10 modules rapportés) ; code de sortie 0 | Confirmé | — |
| A5 | Point d'entrée : « il réexporte le vrai démarrage et `onUpdate` (`index.js:1-7`) » (01:30) | `index.js` fait **4 lignes** et ne réexporte que `onUpdate` ; l'import de `./src/index.js` déclenche le bootstrap par effet de bord ; `manifest.json` `js: "index.js"` | Écart (mineur) | Remplacer par : « Le point d'entrée racine est volontairement mince : il importe `src/index.js` (dont l'exécution enregistre l'extension) et réexporte `onUpdate` (`index.js:1-4`). » |
| A6 | En-tête de 07 : 10 fichiers de tests, 431 tests passés | Rejeu : `npx vitest run tests/bm25-scorer.test.js tests/hybrid-search.test.js tests/embedding-cache.test.js tests/sparse-vector-encoder.test.js tests/corpus-stats.test.js tests/embedding-usage.test.js tests/llm-provider-call.test.js tests/builtin-qdrant.test.js tests/query-embedding.test.js tests/content-vectorizer-core.test.js` → « Test Files 10 passed (10) / Tests 431 passed (431) », exit 0 | Confirmé | — |

### B. Ordre d'exécution (04)

| # | Affirmation contrôlée | Preuve | Statut | Correction proposée |
|---|---|---|---|---|
| B1 | Démarrage : ordre des étapes, migration avant fusion, seule `merge-default-settings` fatale (04:21) | `src/index.js:721-1045` (`initSteps`), boucle `1047-1058`, test fatal `1052-1054` ; migrations `722-883` avant fusion `891-893` ; ordre des étapes conforme au commentaire `709-720` | Confirmé | Corriger la plage : `721-1045` pour `initSteps`, et `1047-1058` (test de fatalité `1052-1054`) au lieu de `1048-1057`. |
| B2 | « La découverte est attendue par l'étape de démarrage, le reste est lancé sans bloquer » (04:33) | `src/index.js:964-973` : `runNetworkStartupWithRecordMigrations(settings)` est appelée sans `return` ni `await`, commentaire « Fire-and-forget » `964-966` ; `src/app/network-startup.js:112-169` : découverte awaitée (retry 3, backoff 2 s→10 s) à l'intérieur de `runNetworkStartup`, puis suppression/index/version lancés sans attente | Écart | Remplacer la phrase par : « La découverte des collections (3 tentatives, backoff 2 s → 10 s) est attendue à l'intérieur de `runNetworkStartup` (`src/app/network-startup.js:112-169`) ; l'étape d'initialisation ne l'attend pas : `runNetworkStartupWithRecordMigrations(settings)` est appelée sans `return` ni `await` (`src/index.js:964-973`, commentaire « Fire-and-forget »). La suppression des collections retirées, le rattrapage des index Qdrant, le nettoyage des fenêtres EventBase et le contrôle de version du transport sont lancés sans bloquer. » |
| B3 | « Si le master switch est OFF, les tâches réseau et les écouteurs sont sautés » (04:38) | `src/index.js:967-973` : tâches réseau réellement sautées ; `980-1031` : les écouteurs sont **enregistrés** ; `981-985` : chaque trigger vérifie `isVectFoxEnabled` avant d'agir ; réactivation : `src/features/settings-panel/action-page.js:212` rappelle `runNetworkStartup` | À nuancer | Remplacer par : « Si le master switch est OFF, les tâches réseau sont sautées (`src/index.js:967-973`) ; les écouteurs restent enregistrés, mais leurs déclencheurs ne font rien (`src/index.js:981-985`). Le réactiver relance le travail réseau sans recharger la page (`src/features/settings-panel/action-page.js:212`). » |
| B4 | Auto-sync sérialisé, déclencheurs, règle de commit (04:44-66) | `src/index.js:565-570` (debounce), `980-999` (déclencheurs) ; `src/features/eventbase/eventbase-chat-sync.js:467-505` (sérialisation, attente des purges) ; `src/features/eventbase/eventbase-workflow.js:102-110` (`getCommitBoundary` ; lag par défaut) ; `eventbase_autosync_settle_lag: true` (`src/index.js:354`) ; tests `eventbase-settle-lag.test.js` présents dans le journal | Confirmé | — |
| B5 | Suppression : instantané, purge même sans auto-sync, refus au milieu, purge avant recherche (04:68-70) | `src/features/eventbase/eventbase-chat-sync.js:203-238` (`noteMessagesDeleted`), `245-288` (`purgeDeletedTailEventsBeforeReply`), `src/features/eventbase/eventbase-reply.js:228-231` ; ordre `rewindStoryState`/`noteMessagesDeleted` avant trigger dans `src/index.js:989-992` | Confirmé | — |
| B6 | Intercepteur : gate `isReply` (master ON + non quiet), jamais sur dry-run (04:76-86) | `manifest.json` `generate_interceptor` ; `src/index.js:578-582` (gate `isVectFoxEnabled && !isQuietPrompt`) ; `src/features/eventbase/eventbase-reply.js:187-196` (quiet) ; commentaire host « after slash commands and never on a dry run » `src/index.js:572-577` | Confirmé (référence à corriger) | Remplacer la référence `src/index.js:583-585` par `src/index.js:578-582`. |
| B7 | Étape de réponse : effacement des blocs, arrêts, requête, timeout, ghosting, citations, finalize (04:90-107) | `src/features/eventbase/eventbase-reply.js:187-314` (fonction complète), `112-124` (`clearInterceptorPrompts`), `52-60` (`buildSearchQuery`), `287-291` (`applyGhosting`) ; `src/index.js:585-613` (profil, budget de scène, finalize, rapport) | Confirmé | Corriger `eventbase-reply.js:187-316` en `187-315` (le fichier a 315 lignes). |
| B8 | LoreBase démarre en parallèle et ne livre qu'au scan World Info (04:86, 123-133) | `src/features/lorebase/lorebase-reply.js:748-768` (`prepareLoreBesideRetrieval` tient les picks après le `retrieve` et `beforeHold`) ; `src/features/lorebase/lorebase-delivery.js:73-74` (listeners `WORLDINFO_ENTRIES_LOADED`/`SCAN_DONE`), `201-215` (armement du scan), `302-303` (chat books) ; `src/features/living-lore/living-lore-scan.js:21,42` | Confirmé | — |
| B9 | Tableau des défauts 04.9 | `src/index.js` : `enabled: true` (143), `should_search_eventbase_on_reply: true` (208), `query: 2` (216), `eventbase_retrieval_top_k: 10` (387), `summarizer_injection_enabled: false` (360), `eventbase_ghost_enabled: false` (382), `agentic_retrieval_enabled: false` (493), `story_arc_mode_enabled: false` (494), `story_arc_auto_link: true` (495), `lorebase_enabled: false` (298), Entity-Lore/Living Lore/Story State OFF (307, 314, 536), `eventbase_core_facts_max: 0` (389), `eventbase_exact_quotes: true` (401), `eventbase_context_profile: true` (396), `eventbase_scene_budget: true` (397), `eventbase_auto_sync_new_chats: false` (420), `eventbase_memory_aware_extraction: false` (405), `eventbase_consolidate_memories: true` (409) | Confirmé | — |
| B10 | « Agent Mode — planificateur : remplacement de la recherche, si actif » (04:200) | `src/features/eventbase/agentic-retrieval.js:5-12` : le planificateur tourne **à côté** de la pré-recherche, qui garde toutes ses places ; `src/index.js:488-494` (commentaire « adds seats beside the pre-search ») ; `planner-seats-core.js:13` (5 sièges ajoutés) | Écart | Remplacer la cellule « Remplacement de la recherche, si actif » par « Recherche : s'ajoute à la recherche de base, si actif ». |
| B11 | « StoryArc — routeur : peut être suivi d'appels de liens » (04:201) | `src/features/eventbase/agentic-retrieval.js:5-15` : routeur, recette, **pick de fils** et **coupe de bloc** ; `src/features/eventbase/story-arc-links.js:711-791` : liens générés par passes après les runs, pas par le routeur | À nuancer | Remplacer par « peut être suivi d'un choix de fils et d'une coupe de bloc (LLM) ; les liens sont construits à part, après les runs ». |
| B12 | Tableau 04.8 : « Entity-Lore : 1 appel par personnage dû, plafonné » (04:206) | `src/features/entity-lore/entity-lore.js:885-914` : la vérification des noms (`askNameCheck`, `946`) est un ou deux appels LLM par run, avant les entrées ; `onEventBaseRunEnded` plafonne à 5 entrées (`entity-lore.js:198-210`) | À nuancer | Ajouter « plus la vérification des noms (1 ou 2 appels LLM par run) » ou renvoyer à la section 8 pour le détail. |
| B13 | Tableau 04.8 : clés LoreBase (1 appel par entrée), Jev (1–2), High Accuracy (1–2 avec Second look), Story State, juge, Recall Lab | `src/features/lorebase/lorebase-keys-core.js:79,84-115` (le modèle LoreBase écrit clés+description en un appel par entrée) ; `lorebase-reply.js:461` (recherche du pool Jev), `466-480` (High Accuracy + Second look) ; `lorebase-extras-core.js:277-280` (3 picks max) ; `lorebase-jev-core.js:19` (0,25) ; `lorebase-bench-judge.js:5` (juge = modèle LoreBase) ; `recall-lab-core.js:1-23` (aucun LLM) | Confirmé | — |
| B14 | 4.6 : `onExtractionRun` après auto-sync et liens StoryArc différés (04:170-171) | `src/features/eventbase/eventbase-workflow.js:673-681` (appel dans `endRun`, condition auto-sync + Story State actif + fenêtres > 0) ; `story-arc-links.js:179-223, 785` (report à `GENERATION_ENDED`) | Confirmé | — (le texte est exact ; c'est le diagramme C4 dérivés qui attribue l'appel aux écouteurs, voir F4.) |

### C. Concepts d'IA (02)

| # | Affirmation contrôlée | Preuve | Statut | Correction proposée |
|---|---|---|---|---|
| C1 | Ordre RAG de la réponse, requête = 2 derniers messages non système, ordre du plus récent au plus ancien (02:39-56, 2.1.1) | `src/features/eventbase/eventbase-reply.js:52-60` (`.filter(!is_system).reverse().slice(0, settings.query)`, macros puis `cleanText`) ; `src/index.js:208,216` (`should_search_eventbase_on_reply: true`, `query: 2`) | Confirmé | — |
| C2 | Fournisseurs d'embeddings, profils, 8 identifiants internes, 5 choix UI, pièces plafonnées à 4 (02:81-88) | `src/features/embedding/providers.js:34-125` ; `embedding-profile-core.js:17-22` (4 types de profils : ollama, llamacpp, koboldcpp, custom) ; `core-page-markup.js:84-91` (5 options UI) ; `src/index.js:390` (`eventbase_max_search_pieces: 4`) | Confirmé | — |
| C3 | « Le code vérifie la dimension des vecteurs et refuse une recherche ou une écriture incohérente » (02:88) | `qdrant.js:71-120` : la voie plugin envoie puis traduit l'erreur « Vector dimension error » de Qdrant ; `builtin-qdrant.js:537-556` : `ensureCollection` compare la dimension stockée à celle du lot avant d'écrire ; `builtin-qdrant.js:855-867` : `validateVectors` vérifie l'homogénéité du lot et les valeurs finies | À nuancer | Remplacer par : « Le code ne valide pas la dimension avant l'envoi sur la voie plugin : Qdrant refuse et l'erreur est traduite (`qdrant.js:71-102`) ; le transport intégré, lui, compare avant d'écrire la dimension de la collection et l'homogénéité du lot (`builtin-qdrant.js:537-556, 855-867`). » |
| C4 | BM25+ : `log(1+tf)`, IDF BM25+ `max(0, log(...)) + 0,5`, `k1=1,5`, `b=0,75`, champ titre/tags ×4 en A2, stemming, stop words (02:143-152) | `bm25-scorer.js:1-14, 28-32, 518-526, 680-725` ; `hybrid-search.js:195-206` (fieldBoosting A2) ; `src/index.js:231-232` | Confirmé | — |
| C5 | « bonus de couverture jusqu'à +10 % lorsque tous les termes de la requête sont présents » (02:147) | `bm25-scorer.js:716-722` : `coverage = matchedTerms / queryTokens.length ; score *= 1 + 0.1 * coverage` — bonus **proportionnel**, pas seulement tout-ou-rien | À nuancer | Remplacer par « bonus de couverture proportionnel à la part des termes de la requête présents, jusqu'à +10 % (`bm25-scorer.js:717-722`) ». |
| C6 | RRF : `k=60` en client, fusion native Qdrant, constante 2 commentée, `Re-rank in Qdrant` off par défaut (02:185-187, 227) | `hybrid-search.js:28, 278-374` ; `builtin-qdrant.js:130-133` (`RRF_QUERY`) ; `src/index.js:275, 483` ; `settings-migration-forced-values.js:44` ; `Doc/technical/hybrid-backend-comparison.md:151-153` | Confirmé | — (voir D3 pour la nuance `rrfK` sur la voie plugin). |
| C7 | Re-rank pondéré 0,55/0,20/0,15/0,10 normalisé ; récence `halfLife = max(40, 0,2 × longueur)` ; ancre 0,20 bornée à 0,5 ; décote d'âge ; variété par type (02:203-225) | `src/features/eventbase/eventbase-retrieval.js:44-49` (poids), `121-155` (récence, normalisation, clamp de l'ancre), `169-173` (ancre), `180-191` (score) ; `memory-tiers.js:34-42` ; `event-variety-core.js:35-63` ; `src/index.js:444-467` | Confirmé | Référence mineure : le clamp 0,5 est dans `_resolveAnchorBoostAmount` (`152-155`), pas dans `_anchorBoostFor` (`169-173`) ; la plage `_normalizeWeights` commence à `137`, pas `140`. |
| C8 | Schéma 1.7, 18 types d'événements, champs 1.4–1.7 (02:257-262) | `eventbase-schema.js:27-46` (18 valeurs, `other` inclus), `48-60` (`1.4` → `sub_tags`, retrait de `factions` ; `1.5` `informed_characters`/`resolved_threads` ; `1.6` `state_basis` ; `1.7` `updates`) ; `README.md:73` pour `concepts` | Confirmé sur le fond ; **À nuancer** pour « 1.4 : concepts » | Le commentaire du schéma ne date pas `concepts` à la 1.4 (il ne cite que `sub_tags` et le retrait de `factions`) ; le rattachement de `concepts` à la 1.4 vient du `README.md:73`. Écrire : « 1.4 : `sub_tags`, retrait de `factions` (`eventbase-schema.js:48-54`) ; `concepts` est présenté par le README comme ajouté en 1.4 (`README.md:73`) ». Corriger aussi la plage des types : `27-46` (la valeur `other` est ligne 45). |
| C9 | Mémoire consciente : `M1…M6`, proches/récents, coût d'embedding par pièce, délai total de 3 s (02:284-291) | `src/features/eventbase/eventbase-memory-neighbors.js:20` (`MEMORY_NEIGHBOR_TIMEOUT_MS = 3000`), `46-61` (`readSimilar` : `searchPiecesWithinCap` puis `searchEventCollection` par pièce), `91-122` ; `memory-neighbors-core.js:34` (3 récents + 3 similaires) ; `src/index.js:390` (4 pièces max) | Confirmé | — (écart README détaillé au §12.5, R1.) |
| C10 | Summarizer Injection (15 événements, sans LLM), Ghosting exige Summarizer, Story State 2 000 caractères, Jev seuil 0,25, Agent Mode (1–6 requêtes, 5 sièges, Qdrant, pas de StoryArc), StoryArc/Qdrant, banc F2 et juge, Recall Lab | `summarizer-injection.js:1-13, 149-155` ; `src/index.js:360-361, 382, 536, 539` ; `lorebase-jev-core.js:19, 97-100` ; `agentic-retrieval.js:430, 446` ; `planner-seats-core.js:13` ; `src/index.js:492-494` ; `story-arc-core.js:166` ; `lorebase-bench-core.js:269-313` ; `lorebase-bench-judge.js:5` ; `recall-lab-core.js:14-19` | Confirmé | — |
| C11 | Budgets 15 % (partagé) ou 8 % plafonné 3 500 tokens (adaptatif), cache LRU 256, file par connexion, télémétrie locale (02:409-421) | `src/shared/context-report.js:146-170` ; `src/index.js:173-180, 413-415` ; `embedding-cache.js:38` ; `model-call-queue.js:16-29` ; `llm-call-report.js:13-57` | Confirmé | Précision possible : la cible adaptative de 8 %/3 500 tokens porte sur `eventBase` seul (`context-report.js:163-165`). |
| C12 | Clés API : « copie locale chiffrée/stockée par l'extension pour le transport intégré » (02:441) | `builtin-credentials.js:14` (`__vecttauri_credentials`), `59-68` (`storeSetJson`), `90-118` ; recherche `encrypt`/`chiffr` dans `src` : **aucun chiffrement** de cette copie | À nuancer (non étayé) | Remplacer par : « elles vivent dans les emplacements de secrets de l'hôte et, sous TauriTavern, dans une copie locale du store d'extension pour le transport intégré (`builtin-credentials.js:14-29, 59-68`) ; aucun chiffrement de cette copie n'apparaît dans le dépôt ». |
| C13 | Nouveau paragraphe 2.12 : pas de détection d'instructions malveillantes dans les contenus envoyés aux modèles d'extraction/sélection (02:445) | `eventbase-extractor.js:532-579` (extrait fabriqué à partir des messages et envoyé), `memory-neighbors.js:45-53` (même contenu assemblé) ; aucun filtre d'instruction malveillante dans ces chemins | Confirmé (négatif limité aux chemins cités) | — |

### D. Embeddings, backends, couche LLM (07)

| # | Affirmation contrôlée | Preuve | Statut | Correction proposée |
|---|---|---|---|---|
| D1 | Table des 8 fournisseurs, profils, batching 32/Ollama 1, hedge 15 s/3, retry 4, limites, cache 256, 501 `transformers` | `providers.js:34-125` ; `embedding-profile-core.js:17-22, 84-105` ; `builtin-embedding.js:22, 142-168, 179-197` ; `vector-api.js:387-425, 501-535, 571-581` ; `constants.js:123-137` ; `embedding-cache.js:38, 73-89, 195-217` ; `builtin-similharity.js:1011-1025` ; `qdrant.js:250-269` | Confirmé | — |
| D2 | « Aucune dimension validée côté client avant envoi (c'est Qdrant qui refuse) » (07:46) | `builtin-qdrant.js:537-556` (`ensureCollection` refuse une dimension stockée différente), `855-867` (`validateVectors`) ; `qdrant.js:70-120` (traduction de l'erreur Qdrant **après** envoi) ; 07 7.2.3 (ligne 99) dit elle-même que le shim vérifie | À nuancer (contradiction interne) | Remplacer par : « aucune dimension n'est imposée par le code : le transport intégré compare la dimension de la collection et celle du lot avant l'écriture (`builtin-qdrant.js:543-550, 855-867`), tandis que la voie plugin laisse Qdrant refuser puis traduit l'erreur (`qdrant.js:70-120`) ». |
| D3 | « le `rrfK` client … n'est pas envoyé » (07:156 ; 7.4.4 l.254 ; 7.8 l.435) | Transport intégré : `RRF_QUERY = {fusion:'rrf'}` sans `rrfK`, test à l'appui (`builtin-qdrant.js:131-133, 1437-1448`, `tests/builtin-qdrant.test.js:648-709`) ; voie plugin : `hybridOptions` contient `rrfK` (`qdrant.js:1222-1226`) et le renvoie aussi pour le rerank (`:1347-1350`) | À nuancer | Remplacer par : « le `rrfK` client (défaut 60) est ignoré par le transport intégré (`RRF_QUERY` reste la fusion RRF par défaut du serveur, commentée « constante 2 », `builtin-qdrant.js:131-133, 1437-1448`) ; il est en revanche transmis au plugin Similharity dans `hybridOptions` (`qdrant.js:1222-1226`), dont l'usage réel n'est pas observable ici ». Préciser de même le 7.8 ligne 8. |
| D4 | Multi-locataires : « avec `qdrant_multitenancy` (off par défaut), tout vit dans une collection partagée » (07:181) | `src/index.js:165` : `qdrant_multitenancy: false` ; `qdrant.js:8-20` : `= true` = une seule collection partagée, `= false` (défaut) = collections séparées ; `qdrant-target.js:66-68` : `settings.qdrant_multitenancy ? shared : own` ; `README.md:401` | Écart | Remplacer le début de la puce par : « **Multi-locataires** : l'option `qdrant_multitenancy`, **désactivée par défaut** (`src/index.js:165`), fait vivre toutes les collections dans une collection partagée (`vecttauri_main` par défaut, ou `qdrant_shared_collection` pour LoreBase) ; chaque point porte alors `content_type = collectionId` et chaque requête un filtre (`qdrant-target.js:64-69`). Quand elle est désactivée, chaque collection a sa propre collection Qdrant (`qdrant-target.js:66-68`). » |
| D5 | Règles A1/A2/A3, A3 = ordre RRF + score cosinus relu, multi-collection = scores RRF, A1 = 0,5/0,5, A2 = RRF/pondéré, suréchantillonnage | `vector-api.js:843-846, 916-946, 1055-1062` ; `qdrant.js:1082-1133, 1194-1206, 1258-1286` ; `hybrid-search.js:129, 208-224, 278-374` ; `bm25-scorer.js:877-879` | Confirmé | — |
| D6 | BM25+ (IDF, couverture, IDF corpus), fusion A2, IDF sur tout le corpus, cache stale-while-rebuild 256 écritures / 10 min, repli IDF local | `bm25-scorer.js:518-526, 680-725` ; `hybrid-search.js:129, 195-206, 480-488` ; `corpus-stats.js:43, 51-52, 104-110, 124-134, 297-309` ; `vector-api.js:1037-1053` | Confirmé | Précision : le déclencheur de 10 minutes exige au moins une écriture depuis la construction (`dirty > 0`, `corpus-stats.js:211-215`) ; le dire si l'on garde « après 256 écritures ou 10 minutes ». |
| D7 | Re-rank JS et re-rank natif Qdrant : formule, `$score` = RRF, off par défaut, Spearman 0,65/0,72, repli | `eventbase-retrieval.js:121-191` ; `builtin-qdrant.js:1469-1481, 1513-1530` ; `src/index.js:483` ; `settings-migration-forced-values.js:44` ; `Doc/technical/hybrid-backend-comparison.md:151-153` ; `qdrant.js:1394-1407` | Confirmé | — |
| D8 | Couche LLM : 3 voies, payload de profil en liste blanche, reasoning/DeepSeek, JSON/cut, types d'erreur, disjoncteur 5/60 s, retries appelants, file 60/60 s + 7 places, timeouts, usage/callback | `llm-provider-call.js:61-101, 104-126, 162-210, 320-336, 482-508, 770-776` ; `connection-profile-core.js:18-29, 84-102, 184-195` ; `agentic-retrieval.js:890-912` ; `eventbase-extractor.js:171-173` ; `model-call-queue.js:16-29, 39-68` ; `llm-call-report.js:152-175` ; `eventbase-workflow.js:54-58, 1319-1349` ; `constants.js:79-80` ; `lorebase-reply-core.js:66` | Confirmé | — |
| D9 | Coûts et clés : compteurs de session sans USD, coût OpenRouter, plafonds locaux sous Web Lock, estimations, clés masquées/copies locales, redaction, redirections | `embedding-usage.js:5-30, 195-217` ; `model-spending.js:11-38, 55-109` ; `llm-provider-call.js:768-776` ; `extraction-preview.js:38-52` ; `builtin-credentials.js:14, 59-68, 90-118` ; `qdrant.js:391-393` ; `builtin-safety.js:60-75, 99-108` | Confirmé | — |
| D10 | §8 et §3.2 : couverture de la table des écarts, « A2 s'il est réglé sur hybrid », citation README 416/1242 | `README.md:409` (5 fournisseurs), `README.md:147` (« toujours A1 ») : la table §8 ne les liste plus ; `eventbase-search.js:29` lit un `eventbase_keyword_scoring_method` absent de `src/index.js` et de l'UI ; `README.md:1242` est dans le dépannage des **lots d'insertion** | À nuancer | Ajouter à la table §8 la ligne « Fournisseurs d'embeddings » (README 409) et, si on la garde, la nuance README 147 ; limiter la citation du hedge à `README.md:416` (ou préciser que 1242 concerne les lots) ; dire que `eventbase_keyword_scoring_method` n'est pas exposé et relève d'une écriture manuelle. |
| D11 | §8 : A3 « un seul appel » = deux requêtes Qdrant ; hedge limité aux insertions ; cache 256 + bypass ; estimation ; rerank ; `vecttauri_main` ; HNSW absent | `qdrant.js:1206, 1258-1272` ; `vector-api.js:571-581, 777-799` ; `embedding-cache.js:38, 78-80, 239-244` ; `qdrant-target.js:12-14` ; `qdrant.js:11` ; `grep -rni hnsw src index.js tests Doc/technical` : aucune occurrence | Confirmé | — |

### E. Glossaire (13)

| # | Affirmation contrôlée | Preuve | Statut | Correction proposée |
|---|---|---|---|---|
| E1 | Core Facts : épinglage auto `should_persist && importance ≥ 8`, bloc séparé, `eventbase_core_facts_max = 0` (13:33) | `features/collections/eventbase-pins.js:20, 92-103` ; `eventbase-store.js:579-582` ; `src/index.js:389` | Confirmé | — |
| E2 | Profil de contexte automatique 8k–1M, actif par défaut (13:105) | `scene-budget-core.js:26-40` ; `src/index.js:396` (`eventbase_context_profile: true`) | Confirmé | — |
| E3 | Second look 3 picks max ; Jev 0,25 ; route `/systemone` ; High Accuracy sans recherche vectorielle (13:41, 65, 75) | `lorebase-extras-core.js:277-280` ; `lorebase-jev-core.js:19` ; `builtin-decisions.js:15` ; `lorebase-reply.js:461` (searchPool seulement dans la branche Jev), `466-480` (High Accuracy + second look) | Confirmé | — |
| E4 | LoreBase exige Qdrant et un modèle d'embedding (13:83) | `lorebase-switch.js:32` ; `lorebase-keys-core.js:79` (clés + description + vecteurs de l'embedding) ; `README.md` (Agent Mode, StoryArc, LoreBase et Entity-Lore exigent Qdrant) | Confirmé | — |
| E5 | StoryArc « remplace la recherche ordinaire par un routeur LLM et un bloc chronologique » (13:141) | `agentic-retrieval.js:5-12` : le routeur est ajouté à côté de la pré-recherche ; les tours ordinaires gardent la pré-recherche ; `story-arc-core.js:80-81, 166` | À nuancer | Remplacer par : « Le **mode** StoryArc ajoute un routeur LLM à la pré-recherche ; pour les questions sur le passé, un bloc chronologique remplace la recherche ordinaire, sinon la pré-recherche est conservée (`agentic-retrieval.js:5-12`). » |
| E6 | Standard « Backend vectoriel par défaut historique » (13:139) | `src/index.js:155` : défaut actuel `vector_backend: 'qdrant'` | À nuancer | Remplacer par : « Backend vectoriel historique (le défaut actuel est Qdrant, `src/index.js:155`) ». |
| E7 | RRF : constante locale 60, native Qdrant « sa propre constante (2 selon le commentaire du code) » (13:129) | Commentaire `builtin-qdrant.js:130-133` ; la voie plugin reçoit `rrfK` dans `hybridOptions` (`qdrant.js:1222-1226`) | À nuancer | Ajouter « dans le transport intégré ; la voie plugin reçoit `rrfK` et laisse le serveur décider » (ou renvoyer à 07). |
| E8 | Mémoire consciente OFF, profils mémoire limités à la récupération, merge de noms déterministe, tests 412 fichiers, LoreBase/Living Lore/Entity-Lore OFF par défaut, Recall Lab sans LLM | `src/index.js:405, 338` ; `memory-profiles.js:1-30` ; `story-arc-merge-suggestions-core.js:1-10` ; `evidence/npm-test.log:8063` ; `src/index.js:298, 307, 314` ; `recall-lab-core.js:1-23` | Confirmé | — |
| E9 | Index des fonctionnalités (renvois aux sections 3, 8, 10, 11, 12) | Contrôlé en phase 2 : les ajouts 12d-I13 sont présents dans 13 (Try-it, Preview memory, Compress older, Where were we, Reçu mémoire, Exact Quotes, Same fact, Query Tester, Memory budget) et les renvois pointés de 11 vers les sous-sections existent (48/48) | Confirmé (échantillon) | — (contrôle exhaustif de chaque ligne de l'index non refait) |

### F. Diagrammes C4 courants et brouillons

| # | Affirmation contrôlée | Preuve | Statut | Correction proposée |
|---|---|---|---|---|
| F1 | C4 L1 (contexte), L2 conteneurs, L2 chaîne IA : acteurs (joueur, agent natif, autres extensions), systèmes externes (hôte, Qdrant, Vectra, stockage, fournisseurs), conteneurs (UI, orchestrateur, moteurs, socle, intégrations), technologies et relations principales | `audit-ia/diagrams/c4-niveau1-contexte.mmd`, `c4-niveau2-conteneurs.mmd`, `c4-niveau2-chaine-ia.mmd` ; modules réels correspondants (`src/index.js`, `features/{eventbase,lorebase,entity-lore,living-lore,vecttauri,vector-backend,embedding,llm-provider,public-api,agent-tools}`) ; relations conformes au câblage `src/index.js:107-135`, `605-613`, `lorebase-reply.js:748-768`, `lorebase-delivery.js:73-74` | Confirmé (structure) | — |
| F2 | C4 L2 conteneurs : seules relations UI → moteurs | L'interface appelle aussi le socle (Database Browser, Diagnostics, tests de connexion) et les intégrations (page Public API, Recall Lab) — `src/features/settings-panel/`, `database-browser/`, `public-api/`, `recall-lab/` | À nuancer (simplification) | Ajouter `UI --> PLAT` et `UI --> INTG`, ou une note « relations UI simplifiées ». |
| F3 | C4 L3 retrieval : `SUM --> placePromptBlock HOST` couvre Summarizer **et ghosting** | `src/features/eventbase/eventbase-reply.js:287-291` : le ghosting retire des messages du prompt par `applyGhosting`, il ne pose pas de bloc ; seul le Summarizer passe par `placePromptBlock` | À nuancer | Scinder : `SUM --> placePromptBlock (Summarizer) HOST` et `INT --> retrait de messages du prompt (ghosting) HOST` (ou annoter l'arête). |
| F4 | C4 L3 dérivés : `HOOKS --> onExtractionRun SS`, boîte « Écouteurs de fin de run » | `src/features/eventbase/eventbase-workflow.js:673-681` appelle `onExtractionRun` dans `endRun` (si auto-sync + Story State actif + fenêtres > 0) ; `src/index.js:107-129` ne l'appelle pas | Écart (mineur) | Remplacer `HOOKS --> onExtractionRun SS` par `EB --> onExtractionRun (fin de run) SS` ; ou renommer la boîte « Fin de run EventBase (endRun) ». |
| F5 | C4 L3 dérivés : références « EventBase (L3 A/B) » et « LoreBase (L3 C) » | Les fichiers courants sont `c4-niveau3-composants-{extraction,retrieval,lorebase,derives}.mmd`, sans étiquettes A/B/C | À nuancer (mineur) | Remplacer par les noms de fichiers ou « L3 extraction/récupération » et « L3 LoreBase ». |
| F6 | Brouillons `audit-ia/diagrams/native-c4/*.native.mmd` | Contiennent encore : le ghosting « retire … les messages **non lus** par EventBase » (inversion, `…eventbase-ia.native.mmd:24`) et `onRunEnded : … Story State` / `Rel(afterrun, storystate, "onExtractionRun")` (`…derives.native.mmd:15,64`) | Écart (brouillons) | Ne pas livrer ces brouillons ; les corriger (ghosting « déjà lus » ; `onExtractionRun` appelé par `endRun`) ou les supprimer pour éviter toute confusion avec les C4 courants. |

**Corrections F3/F4/F5/F6 en phase 2.** Les C4 ont été corrigés : le retrieval porte `SUM -->|bloc Summarizer · retrait ghosting| HOST` (`c4-niveau3-composants-retrieval.mmd:36`) et les dérivés `EB -->|onExtractionRun en fin de run| SS` (`c4-niveau3-composants-derives.mmd:23`) ; les brouillons natifs disent désormais « messages déjà lus » (`native-c4/…eventbase-ia.native.mmd:24`) et `Rel(eb, storystate, "onExtractionRun (fin de run, auto-sync)")` (`native-c4/…lorebase-derives.native.mmd:64`). La simplification UI du C4 L2 est explicitement documentée en 03 (ligne 89). Le libellé 03 §3.3.2 « ghosting retire … déjà lus » et §3.3.4 « Story State n'est pas appelé par ces écouteurs » est conforme au code.

### G. Architecture et diagrammes (03 — phase 2)

| # | Affirmation contrôlée | Preuve | Statut | Correction proposée |
|---|---|---|---|---|
| G1 | Section 03 numérotée 3.0–3.7 ; 21 diagrammes indexés | `03:1` (`# 3. Architecture et diagrammes`) ; `grep '^## '` → 3.0 à 3.7 ; index `03:14-38` ; `ls audit-ia/diagrams/*.mmd` = 21, `*.svg` = 21, `*.png` = 21 ; `diagrams/README.md` présent ; contrôle des liens : 0 mort | Confirmé | — |
| G2 | Contenu C4 et séquences cohérent avec le code (artefact unique, intercepteur, LoreBase parallèle, ghosting « déjà lus », Story State hors écouteurs, démarrage) | `03:50, 77, 102, 139, 139-140, 183` ; recoupements : `manifest.json:6-7` + `index.js:1-4`, `src/index.js:721-1045`, `eventbase-reply.js:187-315`, `lorebase-reply.js:748-768`, `lorebase-delivery.js:72-74, 202-238`, `eventbase-workflow.js:673-681`, `src/index.js:107-129` ; C4 corrigés (voir note ci-dessus) | Confirmé | — |
| G3 | Renvois internes de 03 vers les séquences | Vérifié après correction : `03:99` renvoie à la section 3.5 et `03:206` à la séquence 3.5.1 ; ces deux renvois étaient faux en phase 1 | Corrigé (phase 2) | — |
| G4 | Validation : Mermaid 11.12.2, 21 diagrammes parsés/rendus, PNG inspectés, 4 sources natives parsées | `03:12, 323-329` ; `diagrams/README.md` ; les 21 × 3 fichiers existent ; le relecteur n'a pas relancé Mermaid/Playwright ni inspecté les images | Non vérifié (processus attesté par l'auteur) | — (aucune correction de fond ; si publication, conserver la réserve « non rejoué par le vérificateur ») |

### H. Données et modèle Merise (10 — phase 2)

| # | Affirmation contrôlée | Preuve | Statut | Correction proposée |
|---|---|---|---|---|
| H1 | Section 10 numérotée 10.0–10.7 ; cinq jeux Merise indexés et présents | `10:1` (`# 10.`), `grep '^## '` → 10.0 à 10.7 ; index `10:5-13` ; 5 couples MCD/MLD + vues, chacun en `.mmd`, `.svg`, `.png` ; liens de 03 et 10 : 0 mort | Confirmé | — |
| H2 | Correspondance données réelles : stockage, clés, collections | Échantillon recoupé : `vecttauri_lorebase_keys` (`builtin-qdrant.js:30`), `vf_lorebase_<compte>` et tenant `vf_lorebase_qdrant_<compte>_…` (`lorebase-vectors-core.js:36,45` ; `builtin-qdrant.js:2256-2257`), `chatMetadata.vecttauri_living_lore` (`living-lore-core.js:35`), `vectfox_lorebase_pins` (`lorebase-pins.js:12`), `vectfox_chat_lorebooks` (`lorebase-chat-books.js:37`), `vectfox_lorebase_recent` (`lorebase-carry.js:15`), `vectfox_lorebase_bench_labels` (`lorebase-bench-labels.js:10`), `content_type`/`vecttauri_main` (`qdrant-target.js:14-21, 59-69`) ; `10:31, 46-47, 112, 123` | Confirmé (échantillon) | — (le contenu complet du MCD/MLD n'a pas été re-dérivé ligne à ligne ; voir §12.6.) |
| H3 | Typographie | Vérifié après correction : `10:15` écrit « elles montrent » | Corrigé (phase 2) | — |
| H4 | Renvois de 10 vers 03, 13 et le README des diagrammes | `10:3, 91, 277` ; `audit-ia/diagrams/README.md` existe ; liens valides | Confirmé | — |

### I. Synthèse et recommandations (11 — phase 2)

| # | Affirmation contrôlée | Preuve | Statut | Correction proposée |
|---|---|---|---|---|
| I1 | Section 11 numérotée 11.1–11.7 ; renvois aux sous-sections existantes ; priorités alignées avec 00 | `11:1` et sous-titres 11.1–11.7 ; contrôle automatique de 48 jetons pointés : 0 manquant (7.2.1, 7.3, 7.4, 7.5, 7.6, 7.8, 5.7.1, 5.5.4, 6.18, 6.19, 8.4.8, 8.12, 9.2, 9.6, 9.7, 9.8, 9.9, etc. existent) ; R6 en P1 (`11:124`) comme la dette documentaire de 00 (`00:56`) | Confirmé | — |
| I2 | Écarts 11.4 corrigés (rapports absents, Query Tester, juge = modèle LoreBase, mémoire consciente optionnelle, liste Qdrant unifiée, Try-it) | `11:95-111` ; `11:62, 100` (rapports absents) ; `11:105` (aperçu sans profil/budget/finalize) ; `11:96` (option désactivée par défaut) ; `11:74` (liste Qdrant) ; `11:126` (Try-it) ; `00:43, 56-57` ; `13:123` | Confirmé | — |
| I3 | « Mémoire consciente : au moins un embedding de requête par fenêtre (jusqu'à 4) » (11.4 n° 2) | Vérifié après correction : `11:96` dit « des embeddings de requête par fenêtre (jusqu'à 4, hors cache et texte vide) », aligné sur 05 (`05:29, 504, 609`) | Corrigé (phase 2) | — |
| I4 | 11.1.2 « Sobriété par défaut » après la correction de 00 (B1) | `11:34` : « les fonctions les plus coûteuses ou les plus intrusives sont désactivées par défaut » ; 00:43 énumère les fonctions désactivées et les neuf réglages de continuité actifs | Confirmé | — |
| I5 | Chiffres de 11.2 (7 719 tests, 48 planchers, CI) | `11:51` ; journaux `npm-test.log:8063-8065` et `npm-test-coverage.log:8507,8569` ; `09:425` (CI) | Confirmé | — |
| I6 | « Les 14 rapports historiques sont absents du dépôt » (11.3.1 et 11.4 n° 6) | `11:62` et `11:100`, cohérents avec `00:32` et `09:9.9` | Confirmé | — |

## 12.3 Corrections de références (fichier:ligne)

Contrôle automatique des chemins `.js` et des bornes de plages sur les sections 01, 02, 04, 07 et 13 (les références abrégées `:L-L` ont été vérifiées par lecture) :

| Référence actuelle | Problème constaté | Correction proposée |
|---|---|---|
| `01:30` — `index.js:1-7` | Fichier de 4 lignes ; le contenu cité (réexport du démarrage) n'y est pas | `index.js:1-4` |
| `02:238` — `memory-tiers.js:65-95` | Le fichier a 78 lignes ; `consolidateMemories` occupe 65-78 | `memory-tiers.js:65-78` |
| `02:415` — `src/features/eventbase/eventbase-search-reuse.js` | Fichier inexistant ; il est ailleurs | `src/shared/eventbase-search-reuse.js` |
| `02:257` — « lignes 27-44 » pour les 18 types | La liste va jusqu'à `other` (ligne 45) et `]);` (46) | `27-46` |
| `04:21` — `initSteps` `721-1047` ; fatal `1048-1057` | `initSteps` s'arrête à 1045 ; la boucle et le test fatal sont 1047-1058, test 1052-1054 | `721-1045` ; `1047-1058` (test `1052-1054`) |
| `04:78` — `src/index.js:583-585` pour le gate `isReply` | 583-585 sont un commentaire/l'en-tête de `prepareReplyMemory` ; le gate est 578-582 | `src/index.js:578-582` |
| `04:90` — `eventbase-reply.js:187-316` | Le fichier a 315 lignes | `eventbase-reply.js:187-315` |
| `02:212` et `02:222` — plages `_normalizeWeights` `140-146` et ancre `169-173` | `_normalizeWeights` commence à 137 ; le clamp à 0,5 de l'ancre est dans `_resolveAnchorBoostAmount` 152-155, pas dans `_anchorBoostFor` | `137-146` ; `152-155, 169-173` |

Le contrôle automatique n'a relevé **aucun chemin absent ni aucune plage hors bornes dans 07 et 13** (hors références abrégées). Les autres plages testées des cinq sections sont valides ; des écarts de quelques lignes sans perte de sens sont signalés dans la matrice (C7, D6, D10).

**État final (phase 2).** Toutes les références listées ci-dessus sont corrigées, y compris `02:238` (`memory-tiers.js:65-78`) et les micro-plages de ±1 ligne : `03` `lorebase-reply.js:748-768` et `lorebase-delivery.js:202-308` ; `06`/`09` `memory-preview.js:1-21` ; `09` `diagnostics-dialog-markup.js:715-724`. `node audit-ia/outils/verifier-references.mjs` (19:51) renvoie **`refs=2290 problems=0`** ; notre scan propre ne laisse que le raccourci `06 index.js:605-607` qui désigne `src/index.js`.

Aucun chemin `.js` canonique cité n'est absent du dépôt. Les graphies abrégées sans préfixe (`embedding/providers.js`, `vector-backend/standard.js`, etc.) du tableau 02.14 sont des raccourcis de tableau, pas des chemins canoniques. Les références `index.js:xxx` qui désignent `src/index.js` sont des raccourcis courants ; celles qui désignent le fichier racine de 4 lignes sont signalées ci-dessus (`01:30` corrigé).

## 12.4 Contrôles des chiffres du rapport

| Chiffre annoncé | Vérification | Résultat |
|---|---|---|
| 7 719 tests réussis, 6 ignorés | `audit-ia/evidence/npm-test.log:8064-8065` : `Tests 7719 passed, 6 skipped (7725)` | Confirmé |
| 411 fichiers verts + 1 ignoré | `npm-test.log:8063` : `Test Files 411 passed, 1 skipped (412)` | Confirmé |
| Couverture lignes 90,13 % (branches 83,62 %, fonctions 93,15 %, instructions 89,07 %) | `npm-test-coverage.log:8031` | Confirmé |
| 20 domaines, 449 modules (`src/index.js` inclus), 326 features, 79 shared, 26 sillytavern, 13 app, 4 vendor, 107 279 lignes hors vendor ; `tests/` : 417 fichiers JS dont 412 tests, 117 909 lignes au total dont 114 875 pour les 412 tests | `find`/`wc` sur le checkout (détail A2) ; correction 12d-I11 | Confirmé (chiffres corrigés en phase 2) |
| 2 avertissements ESLint, 0 erreur ; exit 0 | `npm-test.log:7-12` et `EXIT_CODE=0` en fin de log | Confirmé |
| 48 planchers critiques tenus, 10 modules hors planchers | `npm-test-coverage.log:8507, 8569` | Confirmé |
| 431 tests sur 10 fichiers (07) | Rejeu direct (A6) | Confirmé |

## 12.5 Écarts README / code

Les écarts ci-dessous sont **matériellement vérifiés** dans le checkout. « Traitement » indique ce que le rapport en fait déjà ou ce qu'il manque.

| # | Point README | Code / preuve | Verdict | Traitement dans le rapport |
|---|---|---|---|---|
| R1 | `README.md:562` : extraction consciente — « Aucun appel modèle en plus : une lecture de la base et quelques centaines de tokens par fenêtre » | `eventbase-memory-neighbors.js:46-61` : `readSimilar` découpe la fenêtre (`searchPiecesWithinCap`, jusqu'à 4 pièces) et lance `searchEventCollection` par pièce ; chaque recherche passe par l'embedding de requête (`getQueryVector`) — donc jusqu'à un appel d'embedding par pièce, en plus des lectures de la base | **Écart de formulation** : aucun appel **LLM d'extraction** en plus, mais des appels d'**embedding** (fournisseurs concernés) | Déjà nuancé en 02 §2.7 (ligne 292) et 04 §4.3.2 (ligne 60), détaillé en 05 §5.7.1 (verdict Écart sur le coût payant) et 06 §6.18 ; à conserver dans le rapport intégré et à ne pas présenter comme « aucun appel » |
| R2 | `README.md:409` : Provider = « SillyTavern profile, Transformers, Ollama, OpenRouter, vLLM » | `providers.js:34-125` : 8 identifiants (`transformers`, `ollama`, `vllm`, `llamacpp`, `koboldcpp`, `custom`, `openrouter`, `electronhub`) ; l'UI expose 5 choix (`core-page-markup.js:84-91`) ; `llamacpp`, `koboldcpp`, `custom` passent par un profil ; `electronhub` est un héritage non proposé | **Documentation incomplète**, pas contradiction : le choix « SillyTavern profile » couvre les trois fournisseurs via profils ; `electronhub` non mentionné | 02 et 07 (table 7.2.1) sont exacts ; la table 7.8 de 07 la liste désormais (ligne 15). |
| R3 | `README.md:413` : « Max calls / Per seconds — Limite de débit des appels d'embedding. … Les fournisseurs locaux ne sont jamais limités. » | `vector-api.js:501, 512-535, 618-621` : seuls `transformers`, `ollama`, `llamacpp`, `koboldcpp` sont exemptés de la file d'insertion ; vLLM et Custom y sont soumis, bien que vLLM soit `local: true` (`providers.js:57-66`) ; défaut 60 appels/60 s (`src/index.js:173-174`) | **Écart de formulation** ; le défaut 60/60 s n'est pas dit | Signalé en 07 7.8 lignes 2-3 ; repris dans 11.4 n° 4. |
| R4 | `README.md:413` : « Limite de débit des appels d'embedding » | La file ne couvre que les **insertions** (`vector-api.js:618-625`) ; `getQueryVector` (requêtes) ne passe pas par elle | **Limite non documentée** | 07 7.8 ligne 3 ; à conserver |
| R5 | `README.md:416` : « Hedge slow calls — Une requête muette depuis 15 s est renvoyée … OpenRouter, vLLM et les profils Custom (les fournisseurs locaux ne sont jamais doublés) » ; `README.md:1242` | Hedge uniquement dans `insertVectorItems` (`vector-api.js:520-535, 571-581`) ; une requête n'a qu'un retry après échec (`:777-799`) ; exclus : `transformers/ollama/llamacpp/koboldcpp` ; vLLM est `local: true` mais **est** doublé ; `README.md:1242` est dans le dépannage des lots d'insertion et ne promet donc pas le hedge pour les requêtes | **Limite non documentée** (pour 416) ; citation 1242 trop large ; l'affirmation « fournisseurs locaux jamais doublés » est en tension avec vLLM `local:true` (doublé en pratique) | 07 7.8 ligne 4 ; la citation a été restreinte à `README.md:416` ; la tension vLLM/local reste à trancher dans le README |
| R6 | `README.md:134` : A3 « RRF côté serveur, en un seul appel » | `qdrant.js:1206, 1258-1272` : requête hybride + requête dense parallèle pour le cosinus (deux requêtes Qdrant ; un POST au plugin pour la première, un pour la seconde) | **Écart** | 07 7.8 ligne 1 ; formulation corrigée en phase 2 (deux appels du client). |
| R7 | `README.md:147` : EventBase « utilise toujours A1 (BM25) » sur Standard | `eventbase-search.js:29` : `keyword_scoring_method = eventbase_keyword_scoring_method \|\| 'bm25'` ; ce réglage n'apparaît ni dans `src/index.js` ni dans l'UI (seule lecture dans ce fichier et un test) | **Nuance** : A1 par défaut ; A2 seulement par écriture manuelle d'un réglage non exposé | 07 7.3 le nuance et 7.8 n° 16 (ligne 443) précise que le réglage n'est pas exposé. |
| R8 | `README.md:464` : « RRF K : 60 typique » | Client A2 : 60 (`src/index.js:275`) ; transport intégré : constante serveur commentée 2 (`builtin-qdrant.js:130-133`) et `rrfK` ignoré ; voie plugin : `rrfK` envoyé dans `hybridOptions` (`qdrant.js:1222-1226`) | **Nuance** (documentation orientée A2) | 07 7.8 ligne 8 ; voie plugin précisée en 07:156-157, 254-255, 435. |
| R9 | `README.md:470` : tokenizer verrouillé « dans chaque collection Qdrant » | Collection partagée : verrou **par tenant** (`builtin-qdrant.js:606-612, 885-920`) | **Précision manquante**, pas contradiction | 07 7.8 ligne 6 ; à conserver |
| R10 | `README.md:418` : cache exact 256 entrées, clé fournisseur+modèle+endpoint+dimension+empreinte | Exact (`embedding-cache.js:38, 73-89`) ; **sans `crypto.subtle`, le cache est contourné** (`:78-80, 236-244`) — non dit | **Limite non documentée** | 07 7.8 ligne 11 |
| R11 | `README.md:338-340` : compteurs d'embeddings, tokens rapportés par le fournisseur, appels côté hôte exclus, dédoublonnage TauriTavern non validé sur hôte réel | `embedding-usage.js:5-30, 195-217` : compteurs de session, aucun tarif, tokens du fournisseur, dédoublonnage par `__TAURI_RUNNING__` ; la limite est bien écrite dans le README | **Confirmé** ; seule la validation sur hôte réel reste non faite | 07 7.8 ligne 13 ; statut « Non vérifié » sur le seul point d'hôte réel (voir §12.6) |
| R12 | `README.md:444` (Re-rank in Qdrant non équivalent), `README.md:1204` (transformers + Qdrant → 501), `README.md:401` (`vecttauri_main`), `README.md:938` (estimation), `README.md:505-509` (profil secondaire, plafonds) | `builtin-qdrant.js:1469-1481` ; `builtin-similharity.js:1011-1025` ; `qdrant-target.js:12-14` ; `extraction-preview.js:38-52` ; `eventbase-extractor.js:590-606`, `model-spending.js:55-109` | **Confirmés** (le commentaire `qdrant.js:11` cite encore `vectfox_main`, obsolète) | Déjà couverts par 07 7.8 (lignes 7, 9, 10, 12, 15) |

**Point particulier sur les compteurs.** Le README dit lui-même que le dédoublonnage `__TAURI_RUNNING__` « n'a pas été validé sur un hôte réel ». Le code ne contredit pas cette prudence : `embedding-usage.js:195-217` ignore le rapport du plugin quand `__TAURI_RUNNING__ === true` et s'appuie sur le compte du shim ; sans hôte réel, ce chemin n'est pas testé. La classification « Non vérifié » de 07 7.8 ligne 13 est donc exacte ; il ne s'agit pas d'un écart documentaire.

## 12.6 Limites de la vérification

- **Aucun fournisseur réel** (LLM, embedding, Jev) n'a été appelé ; aucun coût, temps de latence ou qualité de sortie n'a été mesuré. Les tests utilisent des hôtes simulés (comme l'indique le journal).
- **Aucun Qdrant réel** : les comportements de Qdrant (réglages d'index par défaut, HNSW, constante RRF native, gestion de `rrfK` par le plugin Similharity, validation de dimension côté serveur) ne sont connus que par le code client et les commentaires ; ils ne sont pas observables dans ce dépôt.
- **Pas de `ST_ROOT`** : `check:host-imports` et `check:profile-request-signal` sont sautés (journal `npm-test.log:41,46`) ; ces contrôles restent à faire sur un checkout SillyTavern.
- **Pas d'hôte TauriTavern réel** : le shim intégré, le stockage `KV`, le dédoublonnage des compteurs (`__TAURI_RUNNING__`), les délais réels et les signaux ne sont pas exercés sur l'hôte.
- **Tests** : le relecteur n'a rejoué lui-même que les 10 fichiers de 07 (**431 tests**, phase 1) ; les rejeux des annexes — 25 fichiers/423 tests (05), 10 fichiers/431 (07) par 12b ; 26 fichiers/759 (06), 47 fichiers/1 791 (08), 142 + 39 (09) et la suite complète 412 fichiers/7 719 tests + 6 ignorés par 12c — sont rapportés par leurs auteurs et n'ont pas été refaits. Les journaux d'évidence de la suite et de la couverture ont été vérifiés ligne à ligne.
- **Périmètre de la phase 2** : 03, 10 et 11 ont été relues pour la structure, la numérotation, les liens, la cohérence et un échantillon de faits ; les **21 diagrammes** n'ont pas été re-rendus ni inspectés visuellement par le relecteur (rendus et parsing attestés par 03 et `diagrams/README.md`), et le contenu complet des MCD/MLD n'a pas été re-dérivé ligne à ligne. Les conclusions de 10 sur les cardinalités conceptuelles restent donc une revue de cohérence, pas une contre-modélisation indépendante.
- **05, 06, 08, 09** n'ont pas été relues intégralement par le relecteur en phase 2 ; elles l'ont été par 12b et 12c, et les corrections ciblées ont été vérifiées par sondage. Les détails opératoires de 04 §4.10 relèvent des sections 05, 06 et 08.
- **Mouvance** : les empreintes du §12.0.1 ont été relevées à 19:52 ; toute modification postérieure les invalide. Les fichiers **`RAPPORT-AUDIT-IA-VECTTAURI.*`** apparus à la racine pendant la phase 2 n'ont pas été relus dans cette tâche (assemblage par le Lead).

## 12.7 Points résiduels (limites, aucune erreur ouverte)

Aucun écart factuel ni micro-écart de référence n'a été identifié dans les versions finales contrôlées. `node audit-ia/outils/verifier-references.mjs`, exécuté par le relecteur à 19:51, renvoie **`refs=2290 problems=0`**. Les derniers points relevés en phase 2 (micro-plages de 03, 06 et 09 ; `04:59` sur l'exception des blocs de raisonnement séparés ; `07` 7.2.2 et 7.7 ; `10:15` ; `11:96` ; `02` déduplication ; `07` 7.8 n° 16) sont corrigés. Il reste trois limites, déjà signalées dans le rapport :

1. **Lot « plateforme » de 09** : les 25 fichiers/438 tests ne sont pas identifiables (risque de double comptage avec `memory-receipt`) ; 09 le déclare explicitement non vérifié (`09:438`). Le total reste non reproductible.
2. **Rapport assemblé** : les fichiers `RAPPORT-AUDIT-IA-VECTTAURI.md/.html/.pdf` n'ont pas été relus dans cette tâche ; vérifier qu'ils reprennent les versions finales et ne réintroduisent pas les corrections de ce fichier.
3. **Vérifications hors dépôt** : aucun fournisseur réel, Qdrant réel, hôte TauriTavern ou `ST_ROOT` n'a été utilisé ; les 21 diagrammes n'ont pas été re-rendus ni inspectés visuellement par le relecteur ; le contenu complet des MCD/MLD n'a pas été re-dérivé.

> **Note du Lead — assemblage final (2 janvier 2027).** Le rapport principal et la synthèse ont été assemblés après la clôture du relecteur, à partir des sections finales. Les contrôles mécaniques de l'assemblage donnent : 21 images Markdown présentes, 13 entrées de chapitre, 146 liens internes HTML valides (ancres décodées), 2 290 références de code contrôlées sans problème, 411 fichiers de test verts et 1 ignoré, 7 719 tests réussis et 6 ignorés dans les journaux d'évidence. Le relecteur n'a pas relu l'assemblage lui-même ; cette note documente les contrôles du Lead et ne remplace pas la vérification indépendante des sections.

## 12.8 Vérifications complémentaires 12b/12c/12d

Les trois annexes ont été lues intégralement : [12b](/home/sam/Documents/VectTauri/audit-ia/sections/12b-verification-sections.md) (sections 05 et 07), [12c](/home/sam/Documents/VectTauri/audit-ia/sections/12c-verification-sections.md) (sections 06, 08 et 09), [12d](/home/sam/Documents/VectTauri/audit-ia/sections/12d-verification-coherence.md) (exhaustivité et cohérence éditoriale). Leur synthèse et l'état de leurs points sont ci-dessous. Les corrections sont vérifiées dans les sections finales, pas sur simple déclaration.

### 12.8.1 Suivi des corrections de 12.1

| # | Correction de 12.1 | État final | Preuve dans la version finale |
|---|---|---|---|
| 1 | 02 §2.2, validation de dimension | Appliquée | `02` énonce désormais la distinction voie plugin / transport intégré (phrase alignée sur 7.2.3) |
| 2 | 02, chemin de réutilisation de recherche | Appliquée | `02` cite `src/shared/eventbase-search-reuse.js` |
| 3 | 04 §4.2, découverte réseau | Appliquée | `04:33` : découverte awaitée dans `runNetworkStartup`, étape d'init non bloquante |
| 4 | 04 §4.8, Agent Mode et StoryArc | Appliquée | `04:200-201` : « Ajout à la recherche de base » ; « pick de fils et coupe de bloc ; liens générés après les runs » |
| 5 | 04 §4.2, écouteurs OFF | Appliquée | `04:38` |
| 6 | 07, sens de `qdrant_multitenancy` | Appliquée | `07:181` : option **désactivée par défaut**, collection partagée si activée |
| 7 | 07, validation de dimension | Appliquée | `07:46` : « aucune dimension imposée par le code… » |
| 8 | 07, `rrfK` | Appliquée | `07:156-157, 254-255, 435` : transport intégré vs voie plugin |
| 9 | 02, copie chiffrée des clés | Appliquée | `02:442` : copie locale du store d'extension, aucun chiffrement dans le dépôt |
| 10 | 13, StoryArc et Standard | Appliquée | `13:153, 155` |
| 11 | Références 01/02/04 | Appliquée | `01:30`, `02:415`, `02:257`, `04:21`, `04:78`, `04:90` et `02:238` (`memory-tiers.js:65-78`) corrigées |
| 12 | Diagrammes C4 | Appliquée | `c4-niveau3-composants-retrieval.mmd:36`, `…derives.mmd:23` et `native-c4/…:24,64` corrigés ; 03 §3.3.2/§3.3.4 aligné |

Points associés soldés : **B12** (04:206 mentionne « Vérification des noms (1 à 2 appels) + 1 appel par personnage dû ») ; **A2 et 12.4** corrigés pour 12d-I11 ; **F3/F4/F5/F6** du §12.2 résolus (note après le tableau F).

### 12.8.2 Vérification 12b (sections 05 et 07)

- **P1 de 12b appliqués** : raisonnement tronqué à 600 points de code au lieu de « complet » (05:222, 521) ; embedding « côté serveur/backend » remplacé (05:352) ; quatre sources locales nommées, vLLM/Custom batchés et limités (05:352, 481) ; dimension (07:46) ; A3 en deux appels du client, RRF en un (07 §7.8 n° 1) ; citation `eventbase-chat-sync.js:388-389, 653-659` (05:109) ; toast conditionnel à 5 fenêtres (05:153, 210) ; renvoi `prompts-i18n.js:876-883` (05:260, 610) ; `src/index.js:143/155` (05:444, 480) ; `rrfK` scoped (07:156-157, 254-255, 435).
- **P1** : tous appliqués. Le point 10 est corrigé (`07:304` nomme désormais les blocs de raisonnement, `</think>`, `</thinking>`, `</thought>`, `</reasoning>`) et le point 12 est complété (`07:431` : « la recherche vectorielle elle-même n'est ni retentée ni hedgée »).
- **P2 de 12b** : les exemples vérifiés sont corrigés — `04:59` mentionne désormais l'exception des blocs de raisonnement séparés (≤ 600 points de code) ; `07` 7.2.2 distingue la route batch (`canEmbedQueryTexts`) de `embedQuery` ; `07` 7.7 étape 5 place le registre dans `insertEvents` et non plus dans `vector-api`. Les autres P2 n'ont pas été revérifiés exhaustivement.
- **Tests** : 12b a rejoué 25 fichiers/423 tests (05, dont 13/209 pour le lot 1) et 10 fichiers/431 tests (07), 0 échec ; le relecteur a reproduit les 10/431 en phase 1. Constats de fond de 12b (embeddings, BM25, RRF, re-rank, cache, files, coûts, clés) cohérents avec la phase 1.

### 12.8.3 Vérification 12c (sections 06, 08 et 09)

- **P1 de 12c traités** : référence au banc LoreBase corrigée en 09 §9.2.10 (`08 §8.4.8/§8.12`) ; lot « plateforme » 438/619 de 09 requalifié non vérifié (« Lot plateforme non recompté », `09:438`) ; Recall Lab présenté sans profil, budget de scène ni finalize en 02 (`02 §2.10`) et 09 (`09:79`) ; 06 écrit « aucun LLM de reclassement » (`06:192`) et aligne le verdict de la mémoire consciente sur 05 (`06:384, 402`) ; tester LoreBase « 20 rapports tous chats confondus » (`08:208`) ; coefficients 4/3 et 2,5 du bloc StoryArc (`08:345`) ; sonde `VectFox_diag` et collections de test (`09:285`) ; expurgation (`09:239`).
- **P2 de 12c** : le point sur l'« âge » est sans objet pour `06:192` — la fraîcheur utilise bien `chatLength − source_window_end` (`_recencyBonus`) ; la décote `memoryDiscount` a une formule distincte avec `−1` (`memory-tiers.js:34-42`). Les autres P2 n'ont pas été repris exhaustivement.
- **Tests** : 26 fichiers/759 (06), 47 fichiers/1 791 (08), 142 + 39 (09) et suite complète 412 fichiers/7 719 + 6 ignorés rejoués par 12c, cohérents avec les journaux ; non refaits par le relecteur.

### 12.8.4 Vérification 12d (B1–B3, I1–I16, C1–C5)

| ID | Point 12d | État | Preuve / reste |
|---|---|---|---|
| B1 | « le reste s'active volontairement » (00) | Traité | `00:43` énumère les neuf réglages de continuité actifs et précise que le réglage initial est enrichi, pas minimal ; plus de phrase absolue |
| B2 | Dette documentaire P2 dans 00 vs P1 dans 11 | Traité | `00:56` : ligne P1 ; `11:124` : R6 en P1 ; 11.6 court terme cohérent |
| B3 | 07/03 non numérotées ; renvois 7.x cassés | Traité | `07:1` (`# 7.`) et 7.1–7.10 ; `03:1`, `10:1` ; les 48 renvois pointés de 11 existent ; 00:77 limite la promesse de résumé aux sections 5 à 9 ; les renvois 03:99/206 sont corrigés |
| I1 | Try-it preset absent | Traité | `09:27` (9.1.1), `09:66` (9.1.4), `13:163, 219`, `00:55`, `11:126` (R8 requalifié) |
| I2 | Preview memory | Traité | `06:136, 404`, `09:29, 67`, `13:111` |
| I3 | Compress older StoryArc events | Traité | `08:360`, `06:277`, `09:68`, `13:31` |
| I4 | Outils de contexte, Mark outdated events | Traité | `09:272-274` (Same fact, Canon, Host breakdown, Memory budget), `06:213` (Mark outdated), `13` (entrées) |
| I5 | Listes Qdrant divergentes | Traité | `00:57`, `11:74`, `13:123` : Agent Mode, StoryArc, LoreBase, Entity-Lore (ricochet), Living Lore |
| I6 | Quantification des 14 rapports | Traité | `11:62, 100` et `00:32` : absents du dépôt ; harnais non versionné |
| I7 | « Query Tester = bloc final » | Traité | `11:105` : « ne rejoue ni profil, ni budget de scène, ni finalize » |
| I8 | Juge « même type de modèle » | Traité | `00:32` : « modèle LoreBase lui-même » |
| I9 | Mémoire consciente sans mention « option » | Traité | `00:34` et `11:96` : option désactivée par défaut |
| I10 | Tableau de volumétrie 448/449 | Traité | `01 §1.2` : ligne `src/index.js` ajoutée ; total 449 |
| I11 | 412 tests / 117 909 lignes | Traité | `01` : 417 fichiers JS dont 412 tests, 117 909 lignes dont 114 875 pour les tests ; `12.2 A2` et `12.4` corrigés |
| I12 | Carte des surfaces (9.1.1) | Traité | `09:27, 29` : Try-it, cartes ChatHistory, Preview/Compress ; `09:64-68` |
| I13 | Glossaire et index incomplets | Traité | `13:31, 51, 111, 121, 133, 145, 163, 183` ; index `13:219-228` |
| I14 | Renvois manquants dans l'intro de 11.4 | Traité | `11:91` ajoute 7.2.1, 9.6.2, 9.6.3 et 2.12 |
| I15 | « Huit options » / neuf interrupteurs | Traité | `00:43`, `04:242`, `11:111` (n° 17) : neuf réglages actifs, quatre paires migrées |
| I16 | Normalisation 03/07/10 | Traité | Numérotation 3.x/7.x/10.x ; 11 renvoie correctement à 7.x ; les deux renvois internes de séquence de 03 sont corrigés (3.5 / 3.5.1) |
| C1–C5 | Coquilles et précisions éditoriales (titre 00, « s'il est présent », périmètre 449/445, rôles LLM, renvois 13.2) | Traités | `00:3` (« trois idées »), `01:56`, `00-cover` (dont 4 vendor), `00:28` (rôles LLM), `13.2` (Story State « 6.15, 2.8, 4.6, 5.5, 9.3 », Agent Mode) |

**Dernier tour de corrections.** Les micro-écarts de références et les P2 vérifiés sont corrigés dans les versions finales : `03:748-768` et `03:202-308` ; `06:136,404` et `09:67` (`memory-preview.js:1-21`) ; `09:274` (`diagnostics-dialog-markup.js:715-724`) ; `04:59` (blocs de raisonnement séparés, 600 points de code) ; `07` 7.2.2 (route batch vs `embedQuery`), 7.7 étape 5 (registre dans `insertEvents`) et 7.8 n° 16 (`eventbase_keyword_scoring_method` non exposé) ; `11:96` (« jusqu'à 4, hors cache et texte vide ») ; `10:15` (« elles montrent ») ; `02` (« proximité de texte » sans « ou tokens »). `node audit-ia/outils/verifier-references.mjs` : `refs=2290 problems=0`.

### 12.8.5 Conclusion des vérifications complémentaires

Les points **B1–B3** de 12d, les points **I1–I16** et les retouches **C1–C5** sont traités dans les versions finales, y compris les renvois de séquence de 03 et le libellé du bloc de raisonnement de 07. Les **P1 de 12b** et de **12c** sont tous appliqués (le lot 438/619 de 09 étant requalifié non vérifié). Aucune régression de fond n'a été constatée dans les sections corrigées lors des contrôles ciblés de cette phase. Il ne reste aucun écart factuel ni de référence dans les sections contrôlées (`check-refs.mjs` : 2 290 références, 0 problème) ; seules subsistent les limites du §12.7 (lot de tests non reproductible de 09, rapport assemblé non relu, vérifications hors dépôt).


---

<a id="ch-13"></a>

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
