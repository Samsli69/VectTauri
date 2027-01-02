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

---

**Rapport complet :** [RAPPORT-AUDIT-IA-VECTTAURI.pdf](RAPPORT-AUDIT-IA-VECTTAURI.pdf) — 13 chapitres, diagrammes C4, cas d'utilisation, séquences et MCD/MLD Merise, fiches détaillées et vérification contradictoire.
