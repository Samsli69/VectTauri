# 12d. Vérification d'exhaustivité et de cohérence éditoriale

> **Audit IA de VectTauri** — commit `301c129eba4b7ec2678a8035170ed4ab19150fa3` — contrôle du 2027-01-02, de 19:22 à 19:45 environ (Europe/Paris).
> **Objet.** Contrôler l'**exhaustivité** du rapport par rapport au README et la **cohérence éditoriale** entre le résumé exécutif (00), les sections détaillées, la synthèse (11) et le glossaire/index (13). Ce contrôle ne rejoue pas l'audit technique : il complète la section 12, qui porte la vérification contradictoire du code.
> **État des fichiers.** Sections relues : 00-cover (19:16), 00-resume-executif (19:24), 01 (19:16), 02 (19:28), 03 (19:26), 04 (19:27), 05 (19:14), 06 (19:21), 07 (19:28), 08 (19:21), 09 (19:19), 11 (19:18), 12 (19:27), 13 (19:27). Les corrections de `12.1` étaient en cours d'application pendant la passe (02, 04, 07, 13 modifiés à 19:27–19:28). Les sections **10**, **12b** et **12c** sont arrivées pendant la rédaction (19:27–19:28) : la 10 n'a été contrôlée que pour sa structure, sa numérotation et ses liens ; 12b/12c ne sont pas analysées ici. **12** se déclare en phase 1 (`task-8`, in_progress) et annonce encore 03, 10, 11 et 05, 06, 08, 09 en phase 2.
> **Périmètre de mon intervention.** Aucun autre fichier n'a été modifié. Les vérifications de chiffres ont été faites sur `audit-ia/evidence/npm-test.log`, `npm-test-coverage.log`, le README et le checkout ; aucune suite complète n'a été rejouée et aucun fournisseur réel n'a été appelé.

## 12d.0 Synthèse des constats

1. **Les chiffres clés sont justes** : 20 domaines, 449 fichiers JS dans `src/`, 326 dans `src/features/`, 107 279 lignes hors `src/vendor/`, 7 719 tests + 6 ignorés, 411 fichiers verts + 1 ignoré, 90,13 % de lignes, 48 planchers, code 0. Deux **imprécisions de périmètre** subsistent (tableau 01 qui totalise 448 au lieu de 449 ; « 412 tests / 117 909 lignes » qui mélange 412 tests et 417 fichiers JS).
2. **La couverture README est large** : toutes les grandes chaînes IA et presque toutes les pages sont traitées (05–09). Trois **angles morts complets** : le **Try-it preset**, l'option **Preview memory before replies** et l'option **Compress older StoryArc events**. S'y ajoutent des **sous-outils de contexte** jamais nommés (Same fact, Possible changes to canon, Host breakdown, VectTauri before World Info scan, carte Memory budget), et des entrées manquantes au glossaire/index.
3. **Trois défauts de cohérence sont bloquants au sens de la grille** : (a) l'affirmation « le reste s'active volontairement » (00) est contredite par 04.9, 06.6.2 et le code ; (b) la dette documentaire est **P2** dans 00 mais **P1 (R6)** dans 11.5 et 11.6 ; (c) la section 07 n'est **pas numérotée comme un chapitre** et ses renvois `7.x` dans 11.2/11.4 sont cassés, tandis que 00 garantit un résumé pour chaque chapitre détaillé (la 03 souffre du même défaut de convention, classé important en I16).
4. **Le concept d'IA et les fonctionnalités se répondent globalement bien.** Les 24 entrées de 02.14 sont rattachées à un module et à une section. Deux compléments conceptuels manquent : « Exact Quotes / Quote similar wording » (embeddings d'expressions) et les enrichissements déterministes de récupération (Memory tiers, Consolidation, state hints), décrits seulement en 06.6.2.
5. **Les sections 03, 07 et 10 doivent être normalisées** avant assemblage (même défaut de convention : titre `NN —` et sous-titres `0.`–`7.` ou `1.`–`9.`). La 10 est arrivée pendant la rédaction et son nom de fichier correspond aux liens de 03. La section 12 doit être rejouée après application des corrections et intégrer ce fichier (`12.8` ou annexe 12d) ; 12b et 12c sont arrivées en fin de passe. La table d'empreintes de 12.0.1 est antérieure aux modifications de 12.1.

Grille de sévérité reprise de la mission : **Bloquant** = contradiction ou fait faux ; **Important** = exhaustivité ou clarté ; **Cosmétique** = forme. Les propositions de texte sont des suggestions, pas des réécritures directes.

---

## 12d.1 Chiffres clés : vérification

| Affirmation | Où | Preuve / mesure | Verdict |
|---|---|---|---|
| 20 domaines dans `src/features/` | 00, 01 (liste) | `find src/features -mindepth 1 -maxdepth 1 -type d` = 20 ; la liste de 01 en nomme 20 | **Confirmé** |
| 449 modules JS source | 00, 01, 12 (A2) | `find src -name '*.js'` = 449 | **Confirmé**, mais voir la précision ci-dessous |
| 326 modules dans `src/features/` | 00, 01 | `find src/features -name '*.js'` = 326 | **Confirmé** |
| Tableau de volumétrie : 326 + 79 + 26 + 13 + 4 | 01:34-42 | Somme = **448** ; le 449e fichier est `src/index.js`, hors des lignes du tableau | **À corriger** (ajouter la ligne `src/index.js` ou le préciser) |
| 107 279 lignes hors `src/vendor/` | 00, 01, 12 | `cat` des `.js` de `src/` hors `src/vendor/` = 107 279 | **Confirmé** |
| 7 719 tests réussis + 6 ignorés | 00, 01, 12 | `npm-test.log:8064-8065` : `Tests 7719 passed \| 6 skipped (7725)` | **Confirmé** |
| 411 fichiers verts + 1 ignoré | 00, 01 | `npm-test.log:8063` : `Test Files 411 passed \| 1 skipped (412)` | **Confirmé** |
| 90,13 % lignes ; 83,62 % branches ; 93,15 % fonctions ; 89,07 % instructions | 00, 01, 12 | `npm-test-coverage.log:8031`, `:8022` | **Confirmé** |
| 48 planchers tenus ; 10 modules signalés hors plancher | 01, 09, 12 | `npm-test-coverage.log:8507` et `:8569` | **Confirmé** |
| 2 avertissements ESLint, 0 erreur, code 0 | 01, 12 | `npm-test.log:7-13`, fin de log `EXIT_CODE=0` | **Confirmé** |
| 412 fichiers de test et 117 909 lignes | 01:42 | 412 fichiers `*.test.js` = **114 875 lignes** ; `tests/` compte **417** fichiers JS (dont 5 utilitaires : `lorebase-book-record.js`, `e2e-global-setup.js`, `bm25.bench.js`, `world-info-scan.js`, `Eventbase-test.spec.js`) = 117 909 lignes | **À reformuler** : « 417 fichiers JS (dont 412 tests), 117 909 lignes ; les 412 tests seuls : 114 875 lignes ». 12.2 A2 et 12.4 reprennent le chiffre comme confirmé : à corriger aussi |
| Commit `301c129e…`, 2027-01-01 23:38:32 +0100, version 2.0.0 | 00, 01 | `git show -s` ; `manifest.json` / `package.json` | **Confirmé** (déjà contrôlé par 12) |
| Tests lancés à 19:03 | 01 | `npm-test.log` : `Start at 19:03:20` | **Confirmé** |

**Précision de périmètre (00-cover et 00-resume).** « 449 modules JavaScript source » et « 107 279 lignes de source hors vendor » ne portent pas sur le même périmètre : les 449 fichiers incluent les **4 fichiers de `src/vendor/`** ; 445 seulement sont hors vendor. La table de 01 est explicite (« `src/` (total) 449 ; 107 279 lignes hors `src/vendor/` »), pas la couverture ni le résumé. Proposer : « **449 fichiers JS dans `src/` (dont 4 dans `src/vendor/` ; 445 hors vendor), 107 279 lignes hors vendor** ».

---

## 12d.2 Matrice de couverture README → rapport

Légende : ✅ couvert et identifiable ; ◐ partiel, seulement technique, ou sous un autre nom ; ❌ absent ou seulement allusif. Les numéros de section sont ceux des chapitres du rapport.

### 12d.2.1 Cœur IA et fonctionnalités principales

| Fonctionnalité / surface README | Réf. README | Couverture constatée | Statut |
|---|---|---|---|
| EventBase — extraction, fenêtrage, validation, stockage, reprise | 44-93, 511-536, 662-723 | 5.1–5.8 ; 4.3, 4.7 ; 2.7 | ✅ |
| EventBase — récupération, re-rank, filtres, injection, budgets | 117-149, 526-537 | 6.1–6.21 ; 4.4 ; 2.2–2.6 | ✅ |
| Summarizer Injection | 99, 685-697 | 6.11 ; 2.8 ; 5.3.2 | ✅ |
| Ghosting | 100, 698-723 | 6.12 ; 5.3.2 ; 2.8 | ✅ |
| Agent Mode | 101, 836-852 | 6.9 ; 2.9 ; 4.8 ; 13.1 | ✅ |
| StoryArc (routage, liens, graphe, entités, mode) | 102, 853-892 | 8.7 ; 6.10 ; 2.9 ; 13.1 | ✅ |
| LoreBase (Jev, High Accuracy, Accurate and Fast, Second look, banc) | 103, 726-781 | 8.4 ; 2.8, 2.10 ; 9.2.10 | ✅ |
| Entity-Lore | 104, 782-807 | 8.5 ; 2.8 | ✅ |
| Living lorebook | 105, 808-825 | 8.6 ; 2.8 | ✅ |
| Story State (note, verrou, undo, retour arrière, empreintes) | 106, 1101-1133 | 6.15 ; 5.5 ; 2.8 ; 13.1 | ✅ |
| Core Facts | 107, 1135-1145 | 6.14 ; 13.1 | ✅ |
| Last retrieval | 107, 1147-1159 | 6.16 ; 9.1.1 ; 9.3.4 ; 9.4.5 | ✅ |
| **Try-it preset** (carte Core, aperçu, Undo, auto-sync du chat) | **109, 194** | **aucune occurrence dans 00–13** ; source `try-it-preset-core.js`, `try-it-preset-card.js` ; test `try-it-preset.test.js` | ❌ **à ajouter** |
| Where were we? | 985 | 9.4.5 ; 8.9 ; 00 ; 11.1.2 | ✅ (absent de 13.1/13.2) |
| Reçu « N souvenirs utilisés » | 987 | 9.4.5 ; 6.16 ; 4.6 | ✅ (absent de 13.1/13.2) |
| Menu baguette / Reply Lore | 979-990 | 9.4.5 ; 8.8 ; 9.1.1 | ✅ |
| Exact Quotes et Quote similar wording | 558-560 | 6.13 ; 2.1.1 ; 6.6.2 ; 9.3.3 | ✅ (concept absent de 02.14) |
| Mémoire consciente (extraction) | 561-562 | 5.5.1 ; 5.7.1 (écart coût) ; 6.18 | ✅ |
| Profils mémoire par personnage/livre | 570-584 | 5.5.3 ; 6.4 ; 13.1 | ✅ |
| Bordure de branche, checkpoints, `Strict branch isolation` | 490-499, 537-565 | 6.3, 6.5, 6.12 (« isolation de branche ») ; 04.9 ; 2.11 | ✅ (libellé anglais non repris) |
| Options de continuité : budgets partagé/adaptatif, split, profil auto, scène | 547-565 | 6.7 ; 4.9 ; 2.11 ; 00/11.4 | ✅ |
| Options de continuité : rappel fils/date, state hints, évolution, Memory tiers, consolidation, presence hints | 478-493, 539, 581 | 6.6.2 (tableau technique) ; 5.5 | ◐ couvert techniquement, mais **liste des activations par défaut absente** et README « huit options » non discuté (voir 12d.4-I15) |
| **Preview memory before replies** | **578** | **absent** ; une seule allusion « l'aperçu mémoire éventuel est affiché » (6.3, E18) ; source `src/shared/memory-preview.js`, `src/index.js:599-612` | ❌ **à ajouter** |
| **Compress older StoryArc events** | **579** | **absent** ; seule mention de « compression StoryArc » dans la liste blanche des profils (6.4) ; réglage `eventbase_arc_compression` | ❌ **à ajouter** |
| Mark outdated events | 539 | 6.6.2 (`changed_since`, `eventbase_version_labels`) | ◐ fait couvert, **libellé UI absent** |
| Auto-sync new chats | 664-683 | 5.5 ; 4.3 ; 04.9 | ✅ |
| Vectorize Content (première lecture, Resume/Catch up, Start over, New collection, `.jsonl`, Read again, Estimate full read) | 903-945 | 5.3.6 ; 5.5 ; 5.6.4 ; 5.8 | ✅ (absent de la carte des surfaces 9.1.1) |
| Slash commands (`/vf-*`) | 991-1037 | 9.4.4 ; 5.3.6 | ✅ |
| API publique (`VectFox`, événements, écritures consenties) | 893-902, 1264-1280 | 9.4.1–9.4.2 ; 9.6.4 ; 8.9 | ✅ |
| Outils agent (`search_memory`, `where_were_we`) | 1279-1282 | 9.4.3 ; 2.9 | ✅ |

### 12d.2.2 Pages et surfaces

| Surface README | Réf. README | Couverture constatée | Statut |
|---|---|---|---|
| Page **Action** (master switch, Memory, Checks, Embedding calls & cache, Recall Lab, Debug, Stored data) | 281-391 | 9.1.1 ; 9.2 ; 9.3 ; 9.5.3 ; 7.2.4 | ✅ |
| Page **Core** (backend, embedding, EventBase model, retrieval, injection, keyword scoring, CJK) | 392-473 | 7.2–7.5 ; 6.8 ; 6.9 ; 7.4.1 ; 7.6 | ✅ |
| Page **ChatHistory** (extraction, retrieval, profil, poids, Story State, Core Facts, Last retrieval, Roleplay memory, sauvegardes, dépenses) | 474-655 | 5 ; 6.4–6.7 ; 6.15 ; 6.16 ; 9.3.4 ; 9.5.3 | ✅ sauf Preview memory, Compress older, Mark outdated (libellé) |
| Page **AutoSync** | 662-723 | 5.3 ; 5.5 ; 6.11 ; 6.12 | ✅ |
| Page **WorldInfo** (LoreBase, Entity-Lore, Living lorebook) | 724-825 | 8.4–8.6 | ✅ |
| Page **RAG** (cadrage, contexte, balise XML, position) | 826-835 | 6.8 ; 6.7 | ✅ |
| Page **AgentMode** | 836-852 | 6.9 | ✅ |
| Page **StoryArc** (liens, LinkGraph, entités, fusions) | 853-892 | 8.7 | ✅ |
| Page **PublicAPI** (marque de requête, réponses aux extensions) | 893-902 | 9.4.2 ; 9.6.4 | ✅ |
| **Vectorize Content** (dialogue, reprise, estimation) | 903-945 | 5.3.6 ; 5.5 | ✅ (mais absent de 9.1.1) |
| **Database Browser**, Chunk Visualizer, Source | 946-978 | 9.5.1 ; 9.5.2 | ✅ |
| Import/export, carte PNG, sauvegardes locales, purge | 946-978, 503-509 | 9.5.2 ; 9.5.3 | ✅ |
| **Recall Lab** | 342-377 | 9.2 ; 2.10 ; 11.3.1 | ✅ |
| **Banc LoreBase** | 726-781 | 8.4.8 ; 9.2.10 ; 2.10 | ✅ |
| **Diagnostics** (4 pages, RP review, token history, check lorebooks, compare by meaning) | 303-341, 489-499, 632-646 | 9.3.1–9.3.6 ; 8.4.8 | ✅ |
| **Gestionnaire de contexte** : Same fact, Possible changes to canon, Host breakdown, VectTauri before World Info scan, carte **Memory budget (bytes)** | 636-646 | **absents** de 9.3.4 ; le budget est traité en 6.7 mais pas la carte ; libellés trouvés dans `diagnostics-dialog-markup.js:537-560` | ❌ **à ajouter** |

### 12d.2.3 Ajouts VectTauri et réglages associés

| Ajout / réglage | Réf. README | Couverture constatée | Statut |
|---|---|---|---|
| Transport intégré / shim Similharity | 1040-1049 | 7.3 ; 9.6.1 ; 2.12 ; 1.6 | ✅ |
| Clés API dans le WebView, store local, ordre de recherche | 1056-1067 | 9.6.1 ; 7.6.2 | ✅ |
| Clé API Jev, suppression, repli | 1069-1076 | 8.4 ; 9.6.1 | ✅ |
| Reasoning effort (None/Minimal/Low/Model default) | 1078-1089 | 5.4.2 ; 7.5 ; 9.8 | ✅ |
| Qdrant direct, sparse, RRF, collection partagée | 1091-1099 | 7.3 ; 6.5 ; 7.4.4 | ✅ |
| **Try-it preset** | 194, 109 | voir ci-dessus | ❌ |
| Auto-sync new chats | 664-683 | 5.5 | ✅ |
| Collection in use here, règles d'activation, pause | 1163-1170 | 6.5 ; 6.3 ; 4.4 | ✅ |
| Anciennes collections supprimées au démarrage (`vf_lorebook_`, `vf_character_`, etc.) | 1174-1187 | une phrase en 4.2 (étape 9) ; pas de traitement dédié | ◐ |
| Standard/Advanced, thèmes, langue d'interface | 281-302, 478-490 | 9.1.1 pour Standard/Advanced et thème ; langue non traitée | ✅ (hors périmètre IA pour la langue) |

### 12d.2.4 Ce qui n'est pas couvert — et pourquoi

- **Hors périmètre IA assumé** : installation, FAQ/dépannage, historique des modifications, crédits. Le rapport le dit en 1.3 ; il n'y a pas lieu d'ajouter ces sections.
- **À ajouter** : Try-it preset ; Preview memory before replies ; Compress older StoryArc events ; sous-outils de contexte (Same fact, Possible changes to canon, Host breakdown, VectTauri before World Info scan, carte Memory budget) ; mention des anciennes collections si l'on veut être exhaustif sur les surfaces de configuration.
- **À préciser** : le tableau de la page ChatHistory (9.1.1) ne cite ni Try-it (Core) ni le dialogue Vectorize Content, ni les cartes Story State/Core Facts/Last retrieval, ni Preview/Compress ; il annonce pourtant une cartographie des surfaces visibles. Ajouter une ligne ou renvoyer vers les sections.

---

## 12d.3 Concepts 02 ↔ fonctionnalités

**Résultat.** Les 24 concepts du tableau 2.14 sont tous rattachés à un module et à une section du rapport ; les fonctions IA majeures ont toutes un concept explicite. Correspondances vérifiées :

| Concept (02) | Fonctionnalité / section | Statut |
|---|---|---|
| RAG, embeddings, similarité, ANN, sparse | EventBase, recherche, 5–7 | ✅ |
| BM25, hybride, RRF | 7.4 ; 6.5 | ✅ |
| Re-rank pondéré, diversification, déduplication | 6.6 ; 2.6 ; 11.2 | ✅ |
| Extraction structurée, mémoire consciente | 5.4, 5.5.1 ; 2.7 | ✅ |
| Summarizer, Story State, Ghosting, sélection/rédaction du lore | 6.11, 6.15, 6.12, 8.4–8.6 ; 2.8 | ✅ |
| Agent Mode, StoryArc (routage, liens) | 6.9, 8.7 ; 2.9 | ✅ |
| LLM-as-a-judge, métriques de récupération | 8.4.8, 9.2 ; 2.10 | ✅ |
| Budgets, replis, cache, files, défense des blocs | 6.7, 7.4, 7.5, 9.6 ; 2.11–2.12 | ✅ (Memory tiers, consolidation, state hints : décrits en 6.6.2, pas en 02) |

**Manques à combler dans 02**

1. **Exact Quotes / Quote similar wording** : cité en 2.1.1 et en 6.13, mais aucun développement conceptuel sur les **embeddings d'expressions** (jusqu'à 30 expressions, une requête) ni sur la différence entre mots exacts et formulation proche. À ajouter en 2.2 (embeddings) ou 2.14, et en 6.13.
2. **Enrichissements déterministes de récupération** (Memory tiers, Consolidation des copies verbatim, state hints, presence hints) : correctement documentés en 6.6.2 et 5.5, mais absents de 02. Ce ne sont pas des concepts d'IA au sens strict ; il suffit de le dire ou d'ajouter une ligne au tableau 2.14, pour que le lecteur de 02 ne croie pas qu'ils n'existent pas.
3. **Rôles LLM du résumé exécutif** : 00 n° 2 cite « extraire, planifier, router, choisir du lore et rédiger ou corriger des fiches » ; il omet **rédiger la synthèse d'état** (Story State) et **proposer des annotations de jugement** (banc LoreBase), alors que 11.1.1 et 2.10 les mentionnent. Ajouter ces deux rôles ou écrire « notamment ».

**Bonne nouvelle éditoriale** : les mises en garde sur le vocabulaire sont cohérentes partout. « re-rank neural » et « agent autonome » n'apparaissent que pour être **niés** (00 n° 2 ; 02.6, 02.9, 02.13 ; 06.6.1 ; 13.1). Aucune occurrence de « full report » dans les sections (seule l'expression « Estimate full read » de 05.5 existe et est correctement traitée). Les autres écarts annoncés par le résumé (« Query Tester : rien n'est envoyé », RRF en un seul appel, hedge/file limités aux insertions, `eventBase.search()` limité à Qdrant, 20 rapports du testeur, `transformers` + Qdrant) sont retrouvés dans 05.7.1, 06.18, 07.8, 08.12 et 09.9, sans contradiction interne.

---

## 12d.4 Contradictions, affirmations trop fortes et incohérences

### A. Bloquants (contradiction ou fait faux)

| ID | Emplacement | Constat | Correction proposée |
|---|---|---|---|
| **B1** | 00, « Ce que le projet réussit le mieux », puce « robustesse par défaut » | « Le système démarre avec la recherche EventBase et les garde-fous de budget ; **le reste s'active volontairement** » est faux. 04.9 donne **Citations exactes ON**, **profil automatique + budget de scène ON**, **Consolidation ON** ; 06.6.2 donne aussi ON pour rappel de fil/date, state hints, évolution des personnages, Memory tiers, presence hints ; le code (`src/index.js:396-409`) active **neuf** réglages de continuité sur une installation neuve. Le README lui-même annonce des options actives par défaut (README:202, 478-486). | Remplacer par : « Les modules IA coûteux et intrusifs (Summarizer, Ghosting, Agent Mode, StoryArc, LoreBase, Entity-Lore, Living Lore, Story State) sont désactivés par défaut. Plusieurs enrichissements et options de continuité sont en revanche actifs : profil automatique, budget de scène, citations exactes, Memory tiers, consolidation, rappel des fils et des dates, indices d'état, évolution des personnages. » |
| **B2** | 00, tableau « Ce qui mérite une action prioritaire », ligne « Réduction de la dette documentaire » | Priorité notée **P2**, alors que 11.5 place R6 (mise à jour de la documentation et des libellés, extension de `docs-truth.test.js`) en **P1** et que 11.6 la met au **court terme**. Contradiction de priorité entre 00 et 11. | Choisir une seule priorité ; recommandation : passer la ligne de 00 en **P1**, ou requalifier R6 en P2 et retirer les corrections documentaires du court terme de 11.6. L'effort S et le caractère bloquant pour la confiance plaident pour P1. |
| **B3** | 07 (titre `# 07 — …`, sous-titres `## 1.` à `## 9.`), 11.2, 11.4, 12, 00 | 07 n'est **pas numérotée comme un chapitre** (ni `# 7.`, ni `7.1`…), contrairement à 01, 02, 04, 05, 06, 08, 09, 12, 13. Or 11.2 cite `7.3, 7.4, 7.5, 7.6` et 11.4 renvoie à `7.8` ; 12 utilise « 07 §8 », « 07 §3.2 ». Un lecteur qui suit le renvoi 7.8 ne le trouve pas comme titre. Par ailleurs 00 affirme « **Chaque chapitre détaillé comporte son propre résumé** » : 07 n'a pas de résumé factuel (ni 03). | Normaliser 07 en `# 7. …` et `## 7.1` à `## 7.9` (ou, à défaut, corriger tous les renvois 11.2/11.4/12 vers « 07 §x »). Ajouter un « Résumé factuel » à 07 (et, par cohérence, à 03), ou remplacer la phrase de 00 par « Chaque section d'audit détaillée (5 à 9) comporte son propre résumé ». |

### B. Importantes (exhaustivité, clarté, cohérence de preuve)

| ID | Emplacement | Constat | Correction proposée |
|---|---|---|---|
| **I1** | 00, 09.1.1, 13.1, 13.2 | **Try-it preset** est absent de tout le rapport, alors qu'il figure dans le tableau des fonctions (README:109), dans le parcours de premier démarrage (README:194), qu'il est identifié comme ajout VectTauri, qu'il possède `src/features/settings-panel/try-it-preset-core.js` et `try-it-preset-card.js` et un test `tests/try-it-preset.test.js`. Conséquence : 00 P2 et 11.5 R8 recommandent de « fournir un preset recommandé » sans partir de celui qui existe. | Ajouter une entrée en 9.1.1 (carte de la page Core) et un paragraphe en 9.4 ou 9.5 : interrupteurs activés, aperçu, Undo, limites (ne touche ni backend, ni profils, ni clés, ni modèles ; Undo perdu au rechargement ; auto-sync du chat courant). Requalifier R8 : « étendre le Try-it preset en presets minimaux/recommandés/maximaux ». |
| **I2** | 06.3, 06.16, 09.5 | **Preview memory before replies** (README:578) n'est pas développée : une seule allusion en 6.3 E18. Le dispositif suspend la génération après la recherche et affiche souvenirs, résumé, épingles, Story State et picks LoreBase ; les appels ont déjà eu lieu. | Ajouter au déroulé (6.3, après E18) et aux limites (6.19) : ce qui est montré, ce qui est déjà facturé, et le fait que TauriTavern peut encore modifier le prompt au traitement World Info. Source : `src/shared/memory-preview.js`, `src/index.js:599-612`. |
| **I3** | 08.7, 06.4, 06.6.2 | **Compress older StoryArc events** (README:579) est absent ; seule la mention « compression StoryArc » apparaît dans la liste blanche des profils (6.4). Le mécanisme (détails de lieu/date retirés après 100 messages, cause après 500, exceptions) n'est décrit nulle part. | Ajouter en 8.7 et signaler en 6.10/6.11 : seuils, exceptions (importance ≥ 8, fil, public, fenêtres invérifiables), réglage `eventbase_arc_compression`, absence de réécriture des événements stockés. |
| **I4** | 09.3.4, 06.6.2 | Les sous-outils **Same fact**, **Possible changes to canon**, **Host breakdown**, **VectTauri before World Info scan** et la carte **Memory budget (bytes)** (README:636-646) ne sont pas dans le tableau des outils de contexte (9.3.4), alors que le code les expose (`src/features/diagnostics/diagnostics-dialog-markup.js:537-560`) et que le rapport traite le budget en 6.7. Par ailleurs, le libellé **Mark outdated events** (README:539) n'est pas associé à `changed_since`/`eventbase_version_labels` (6.6.2). | Ajouter ces lignes à 9.3.4 (outil, coût, limite, source) ; nommer « Mark outdated events » dans 6.6.2 à côté de `changed_since` ; rappeler dans 6.7 que la carte Memory budget est un instantané avant compression du lore. |
| **I5** | 00 P2, 11.3.2, 13.1 | Les listes de dépendances Qdrant divergent : 00 P2 cite **Agent Mode, StoryArc, LoreBase** ; 11.3.2 cite **Agent Mode, StoryArc, LoreBase, Living Lore** ; le README (limites, 1206) cite **Agent Mode, StoryArc, LoreBase, Entity-Lore** ; 08.5 et 08.12 disent qu'Entity-Lore exige Qdrant par ricochet ; le code exige Qdrant pour Living Lore (`src/features/living-lore/living-lore.js:64,102`, `noQdrant`). Chaque liste est incomplète. | Retenir une liste unique, par exemple : « Agent Mode, StoryArc, LoreBase, Entity-Lore (par ricochet) et Living Lore nécessitent Qdrant ; Standard conserve un rappel limité aux candidats ANN. » Ajouter cette liste en 00, 11.3.2, 13.1 (Agent Mode, LoreBase, Entity-Lore, Living Lore) et signaler que le README omet Living Lore. |
| **I6** | 11.3.1, 11.4 n° 6, comparés à 00 n° 6 et 09.9 n° 3 | 11.4 dit « Les 14 rapports historiques **ne sont pas tous** dans le dépôt » ; 11.3.1 dit « les rapports historiques et le harnais du protocole **ne sont pas tous versionnés** ». 09.9 n° 3 et 00 n° 6 disent que les 14 rapports sont **absents** du dépôt. La quantification est contradictoire. | Harmoniser : « Les 14 rapports historiques sont **absents du dépôt** (pièces jointes) ; le harnais du protocole n'est pas versionné. » Renommer la ligne 11.3.1 « Harnais et rapports hors dépôt ». |
| **I7** | 11.4 n° 11 | « `Query Tester` et `/vf-search` présentés comme **le bloc final** » force le texte du README, qui dit seulement « ce qu'EventBase injecterait » (README:325) et « renvoie le texte qu'EventBase injecterait » (README:1273). Le vrai écart est que l'aperçu n'applique ni profil, ni budget de scène, ni finalize. | Remplacer par : « `Query Tester` et `/vf-search` affichent « ce qu'EventBase injecterait » ; l'aperçu n'applique ni profil mémoire, ni budget de scène, ni finalize, d'où un écart possible avec le bloc réellement injecté. » |
| **I8** | 00 n° 4 | « le banc LoreBase juge avec le **même type de modèle** que celui évalué » est plus faible que 02.10 (« le juge est le modèle LoreBase »), 11.3.1 (« jugé par le modèle LoreBase ») et 08.4.8 (« jugement du modèle LoreBase »). | Écrire « avec **le modèle LoreBase lui-même** » (et renvoyer à 02.10 / 11.3.1). |
| **I9** | 00 n° 5, 11.4 n° 2 | La phrase « La mémoire consciente ajoute des appels d'embedding par fenêtre » arrive après « Par défaut, l'auto-sync… » sans préciser que la mémoire consciente est **désactivée par défaut** (04.9 ; 2.11). Le tableau 11.4 n° 2 omet la même précision. | Ajouter « quand l'option **Show stored events to the extractor** est activée (off par défaut, 04.9) » dans 00 n° 5 et 11.4 n° 2. |
| **I10** | 01:34-42 | Le tableau de volumétrie additionne 448 alors que le total affiché est 449 ; `src/index.js` n'apparaît pas. | Ajouter la ligne `src/index.js | 1 | point d'entrée` ; le total 449 devient exact. |
| **I11** | 01:42, 12.2 A2, 12.4 | « `tests/` : 412 fichiers de test ; 117 909 lignes » : les 117 909 lignes sont celles des **417** fichiers JS de `tests/`, pas des 412 seuls (114 875 lignes). 12.2 A2 et 12.4 donnent ce chiffre comme confirmé. | Écrire : « `tests/` : 417 fichiers JS, dont 412 tests ; 117 909 lignes au total, 114 875 pour les 412 tests » ; corriger 12.2 A2 et 12.4 en conséquence. |
| **I12** | 00, 09.1.1 | La carte des surfaces visibles (9.1.1) omet le Try-it preset, le dialogue Vectorize Content, les cartes Story State/Core Facts/Last retrieval et Preview/Compress, alors qu'elle se présente comme une cartographie des surfaces. | Compléter 9.1.1 par les surfaces manquantes, avec renvoi vers 5.5 (Vectorize), 6.15/6.14/6.16 et le nouveau passage Try-it ; ou préciser qu'elle ne liste que les surfaces de diagnostic. |
| **I13** | 13.1, 13.2 | Le glossaire et l'index ne contiennent ni **Try-it preset**, ni **Where were we?**, ni **Reçu mémoire**, ni **Preview memory**, ni **Compress older StoryArc events**, ni **Exact Quotes** (le glossaire n'en parle pas ; l'index parle de « Citations exactes »), ni **Same fact/Possible changes to canon**, ni **Query Tester**. 13.2 renvoie Story State à « 4, 6 » et omet les sections 2, 5, 9, 10, 11 pour plusieurs entrées. | Ajouter les entrées manquantes au glossaire (au moins Try-it preset, Where were we ?, Reçu mémoire, Exact Quotes, Preview memory, Compress older StoryArc events) et à l'index (Try-it preset, Where were we ?, Reçu mémoire, Preview memory, Compress older, Same fact/canon) ; vérifier les renvois de section. |
| **I14** | 11.4, phrase d'introduction | « Le détail figure dans les sections 5.7.1, 6.18, 7.8, 8.12, 9.9 » : les points 14 (fournisseurs d'embedding), 15 (exports/rapports) et 16 (injection) ne sont pas détaillés dans ces cinq sections, mais en 7.2.1, 9.6.3 et 2.12/9.6.2. | Ajouter ces renvois dans l'introduction ou dans la dernière colonne du tableau. |
| **I15** | 04.9 ; README:202, 478-486 ; `src/index.js` | Le README annonce « huit options » de continuité actives et une table de **neuf** interrupteurs (Automatic context profile, Scene-based memory budget, Recall open threads, Recall by date, Quote exact words, Character state hints, Character evolution, Memory tiers, Consolidate overlapping memories), avec « chaque ligne représente une paire » alors que la ligne Quote exact words est seule. Le code active les neuf (`src/index.js:396-409`) et ne migre que quatre paires (`:843-846`). Le rapport n'en parle pas ; l'ajouter sans vérifier propagerait l'écart. | Ne pas reprendre « huit options » sans note. Ajouter à 04.9 la liste des neuf réglages actifs et, dans 11.4 ou 05.7.1, signaler l'écart README (huit/neuf, quatre paires). |
| **I16** | 03 (titre `# 03 —`, sous-titres `## 0.` à `## 7.`), 07 (titre `# 07 —`, `## 1.` à `## 9.`), 10 (titre `# 10 —`, `## 0.` à `## 7.`) | 03, 07 et 10 sont numérotées de 0/1 à 7/9 comme des documents autonomes. Dans 03, le « ## 7. Validation et limites » entre en collision avec le chapitre 7 (embeddings) et le « ## 3. C4 niveau 3 » devient « 3. » alors que 3 est le chapitre. Dans 10, les sections 0 à 7 ne sont pas préfixées `10.`. Les liens de 03 vers `10-donnees-merise.md` sont désormais valides (10 arrivée à 19:28). | Normaliser 03, 07 et 10 avec la même convention que les autres chapitres (`# 3.`/`3.x`, `# 7.`/`7.x`, `# 10.`/`10.x`), en adaptant les renvois internes de 03 et 10. À défaut, corriger tous les renvois de 11.2/11.4/12 vers la numérotation interne. |

### C. Cosmétiques

| ID | Emplacement | Constat | Correction proposée |
|---|---|---|---|
| **C1** | 00, titre « Le verdict en trois phrases » | Suivent **trois paragraphes** de plusieurs phrases, pas trois phrases. | « Le verdict en trois idées » (ou réduire à trois phrases). |
| **C2** | 01:56 | « Le relevé de couverture, **s'il est présent**, est dans `audit-ia/evidence/npm-test-coverage.log` » alors que le fichier existe, est cité en 00 et 12 et a servi aux chiffres. | « Le relevé de couverture est dans `audit-ia/evidence/npm-test-coverage.log`. » |
| **C3** | 00, 00-cover | « 449 modules JavaScript source » et « 107 279 lignes de source hors vendor » mêlent deux périmètres (449 inclut 4 fichiers vendor). | Préciser « 449 fichiers JS dans `src/` (dont 4 vendor), 107 279 lignes hors vendor » (ou 445 modules hors vendor). |
| **C4** | 00 n° 2 | La liste des rôles LLM omet la synthèse d'état et le jugement du banc. | Ajouter « résumer la situation présente » et « proposer des annotations d'évaluation ». |
| **C5** | 13.2 | Entrée « Story State → sections 4, 6 » alors que Story State est aussi en 2, 5, 9 et 11 ; « Agent Mode → 6 » alors qu'il est en 2, 4, 11. | Mettre les sections principales et secondaires, par exemple « 6.15, 2.8, 5.5 ». |

---

## 12d.5 Tableau 11.4 : traçabilité point par point

| # | Sujet | Détail vérifié dans | Statut |
|---|---|---|---|
| 1 | Query Tester « rien n'est envoyé » | 9.9 n° 1 ; 6.18 ; 6.19 ; 9.3.3 | ✅ cohérent avec 00 n° 6 et P1 |
| 2 | Mémoire consciente « aucun appel modèle en plus » | 5.7.1 n° 1 ; 6.18 | ✅ fond ; ajouter « quand l'option est activée » (I9) |
| 3 | Qdrant RRF « en un seul appel » | 7.8 n° 1 ; 6.18 | ✅ |
| 4 | Hedge et file d'embeddings | 7.8 n° 3-4 | ✅ |
| 5 | `eventBase.search()` limité à Qdrant | 9.9 n° 2 | ✅ |
| 6 | Rapports Recall Lab | 9.9 n° 3 | ❌ quantification à aligner (I6) |
| 7 | Budgets partagé/adaptatif facultatifs | 6.18 ; 6.19 ; 6.7 | ✅ |
| 8 | `state_basis` et `character_evolution` | 5.7.1 n° 2 | ✅ |
| 9 | Testeur LoreBase, 20 rapports | 8.12 | ✅ |
| 10 | Living Lore : passages faux / mises à jour retirées | 8.12 | ✅ |
| 11 | Query Tester et `/vf-search` « bloc final » | 6.18 ; 6.19 ; 9.9 n° 1 | ❌ formulation trop forte (I7) |
| 12 | `Suppress all warnings` persistant | 9.9 n° 6 | ✅ |
| 13 | `transformers` + Qdrant | 7.8 n° 7 | ✅ |
| 14 | Fournisseurs d'embedding | 7.2.1 (huit identifiants, `electronhub` héritage) | ✅ fond ; renvoi absent de l'intro de 11.4 (I14) |
| 15 | Exports et rapports | 9.6.3 ; 9.9 n° 5 ? | ✅ fond à confirmer par 9.6.3 ; renvoi absent de l'intro |
| 16 | Filtrage d'injection de prompt | 2.12 ; 5.7.2 ; 9.6.2 | ✅ fond ; renvoi absent de l'intro |

Aucun doublon accidentel manifeste n'a été trouvé. Les reprises 00 ↔ 11.2, 11.4 ↔ 5.7.1/6.18/7.8/8.12/9.9, 02.12 ↔ 9.6 et 13 ↔ sections sont des synthèses assumées ; il suffit de garder les renvois exacts (I14) et de corriger les divergences ci-dessus. Les corrections techniques de 12.1 (index.js:1-4, inversion `qdrant_multitenancy`, etc.) ont été reportées dans 02, 04, 07 et 13 pendant la passe ; 12.0.1 doit régénérer ses empreintes (voir 12d.7).

---

## 12d.6 Glossaire (13) vs contenu

- **Définitions conformes** aux sections : Agent Mode, Core Facts, Ghosting, High Accuracy, Jev, LoreBase, Living Lore, MCD/MLD, Memory tiers (absent), profils, Recall Lab, Re-rank, supersession, RRF, Story State, StoryArc, Summarizer, timeout, Top-K, verrou, etc. Les renvois `src/...` sont cohérents avec 07/12.
- **Termes présents dans le rapport mais absents du glossaire** : Try-it preset, Preview memory, Compress older StoryArc events, Where were we ?, Reçu mémoire, Exact Quotes (et Quote similar wording), Same fact/Possible changes to canon, Query Tester, carte Memory budget, `huit options` de continuité. Les ajouter ou renvoyer à la section 6/9 correspondante.
- **Index 13.2** : il couvre les fonctionnalités principales, mais omet les trois angles morts et les ajouts VectTauri récents ; « Story State » ne renvoie qu'à 4 et 6 ; « Exact Quotes » n'y figure pas sous ce nom. Compléter une fois les ajouts de 12d.4-I1/I2/I3/I4/I13 faits.
- **Index des sources 13.3** : cohérent avec 05.8/07.9/08.13/09.9 ; ajouter `memory-preview.js`, `try-it-preset-core.js` et `arc-compression` si les sections correspondantes sont ajoutées.

---

## 12d.7 Structure, plan et renvois

- **Ordre annoncé (00 « Comment lire la suite », 01 §1.8)** : 00 (couverture, résumé), 01, 02, 03, 04, 05, 06, 07, 08, 09, 10, 11, 12, 13. État constaté : toutes les sections 00 à 13 sont présentes (10 arrivée à 19:28) ; l'ordre des préfixes est conforme, 03 et 10 encadrent correctement 04 et 11. Les annexes 12b, 12c, 12d ne sont pas prévues par le plan de 00 ; elles se placent après 12 comme vérifications complémentaires (12b/12c pour le fond, 12d pour l'éditorial) ou doivent être fondues dans 12.
- **Numérotation** : 01, 02, 04, 05, 06, 08, 09, 11, 12, 13 utilisent `# N.` et `N.x` ; **03** (`# 03 —` et `0.`–`7.`), **07** (`# 07 —` et `1.`–`9.`) et **10** (`# 10 —` et `0.`–`7.`) ne suivent pas la convention. Voir B3 et I16. Un choix unique est nécessaire avant l'assemblage, car 11.2/11.4 citent 7.x et 12 cite « 07 §x ».
- **Résumés** : 05, 06, 08 et 09 ont un « Résumé factuel » ; **07, 03 et 10 n'en ont pas**. La phrase de 00 « Chaque chapitre détaillé comporte son propre résumé » doit être complétée ou nuancée.
- **Renvois 11.4/11.2** : `7.8`, `7.5`, `7.6`, `7.3`, `7.4` supposent la renumérotation de 07 ; `6.18`, `5.7.1`, `8.12`, `9.9` existent. `12` cite en plus « 07 §8 » : harmoniser.
- **12** : le fichier est marqué **phase 1 / task-8 in_progress** ; 12.0.1 donne des empreintes antérieures aux modifications de 12.1 (02, 04, 07, 13 modifiés à 19:27–19:28) et 12.6/12.7 annoncent 03, 10, 11, 05, 06, 08, 09 en phase 2. 12.2 A2 et 12.4 reprennent le chiffre « 412 tests / 117 909 lignes » sans distinguer les 5 utilitaires (I11). **12d doit être intégré** : proposition de titre « **12.8 Vérification d'exhaustivité et de cohérence éditoriale** » (ou annexe 12d si le Lead préfère), avec renvoi depuis 12.7 et mise à jour des empreintes. 12b et 12c sont arrivés en fin de passe ; aucun 12a n'est présent.
- **Fichier 03 et section 10** : les liens `10-donnees-merise.md` de 03:1, 03:334 et de l'index 13 sont désormais valides ; 10 est bien livrée sous ce nom. Reste à normaliser la numérotation (I16) et à vérifier que 10 reste cohérente avec 03 et 13 après cette normalisation.

---

## 12d.8 Corrections prioritaires proposées au Lead

**Bloquant — à traiter avant assemblage**

1. **B1** : réécrire la phrase « le reste s'active volontairement » (00, « robustesse par défaut ») selon la proposition ci-dessus ; ajouter si possible une ligne sur les neuf réglages de continuité actifs et les quatre paires migrées (I15).
2. **B2** : aligner la priorité « dette documentaire » : P1 (R6) partout, ou P2 partout avec retrait du court terme de 11.6.
3. **B3** : normaliser la numérotation de 07 (et de 03) et corriger les renvois `7.x` / « 07 §x » de 11.2, 11.4, 12 ; ajouter un résumé à 07, ou modifier la promesse de 00.

**Important — exhaustivité et clarté**

4. **I1** : ajouter le **Try-it preset** (9.1.1 + un paragraphe 9.4/9.5) et requalifier R8 à partir de ce preset existant.
5. **I2/I3/I4** : ajouter Preview memory before replies, Compress older StoryArc events et les cartes/outils de contexte manquants (6.3/6.19, 8.7, 9.3.4, 6.6.2 pour Mark outdated events).
6. **I5** : unifier la liste Qdrant (00 P2, 11.3.2, 13.1) : Agent Mode, StoryArc, LoreBase, Entity-Lore (ricochet), Living Lore ; signaler l'omission du README pour Living Lore.
7. **I6** : remplacer « ne sont pas tous » par « sont absents du dépôt » (11.3.1, 11.4 n° 6).
8. **I7/I8/I9** : corriger le libellé « bloc final » (11.4 n° 11), « même type de modèle » (00 n° 4), et préciser que la mémoire consciente est optionnelle (00 n° 5, 11.4 n° 2).
9. **I10/I11** : corriger le tableau de volumétrie de 01 (448 + `src/index.js`) et la ligne tests (417 fichiers JS / 412 tests ; 117 909 / 114 875 lignes) ; répercuter en 12.
10. **I12/I13/I14** : compléter 9.1.1, le glossaire/index 13, et les renvois de l'intro de 11.4.
11. **I16** : normaliser la numérotation de 03, 07 et 10 (ou corriger les renvois de 11.2/11.4/12 vers leurs numérotations internes) ; les liens 03→10 sont valides.

**Cosmétique**

12. **C1–C5** : titre « trois phrases », mention « s'il est présent », périmètre 449/445, rôles LLM de 00 n° 2, renvois de 13.2.

---

## 12d.9 Points non vérifiables et réserves

- **Section 10 et annexes 12b/12c arrivées en fin de passe** : pour 10, seuls le titre, les sous-titres, le nom de fichier et les liens depuis 03/13 ont été contrôlés ; le contenu Merise n'est pas relu ici. 12b et 12c n'ont pas été analysées ; elles portent sur le fond technique.
- **Section 12 en phase 1** : les corrections de 12.1 ont été appliquées en partie pendant la passe (02, 04, 07, 13) ; je n'ai pas relu la matrice 12.2 dans son intégralité ni revérifié chaque référence technique. La cohérence finale dépend de la mise à jour des empreintes, de l'intégration de 06/08/09/11 et de 12d.
- **Comportement réel non exécuté** : je n'ai pas lancé TauriTavern, Qdrant, un LLM ou un fournisseur d'embeddings ; les ajouts Try-it, Preview memory, Compress older et les cartes de contexte sont vérifiés par le README, le code et l'existence de tests, pas par clic ou exécution. Les chiffres de tests/couverture sont ceux des journaux d'évidence, non rejoués par mes soins.
- **Couverture partielle de certains détails README** : les comportements exacts des nouvelles options de continuité (seuils 100/500, conditions d'application), les interactions entre Preview memory et World Info, et l'effet réel du Try-it sur une installation existante n'ont pas été rejoués. Ils devront être décrits à partir du code, comme le fait déjà 06.6.2.
- **Section 03** : je n'ai pas validé les 21 diagrammes ni les rendus (hors périmètre éditorial) ; seule la cohérence de numérotation, de liens et de renvois a été contrôlée.

---

## 12d.10 Conclusion

Le rapport est globalement **complet sur le cœur IA** et ses chiffres structurants sont exacts. Les risques éditoriaux ne sont pas dans les démonstrations techniques, mais dans trois zones : (1) une phrase du résumé qui généralise à tort l'opt-in, et une priorité documentaire divergente entre 00 et 11 ; (2) l'absence de trois fonctionnalités README (Try-it preset, Preview memory, Compress older StoryArc events) et de quelques outils de diagnostic ; (3) une normalisation inachevée de la numérotation de 03/07/10 et des renvois, avec une section 12 encore en phase 1.

Une fois B1–B3, I1–I16 traités, le rapport pourra affirmer sans réserve qu'il couvre les fonctionnalités IA du README et que le résumé exécutif, la synthèse et les sections détaillées disent la même chose. En l'état, il est publiable avec ces réserves explicites, mais les corrections bloquantes sont rapides et doivent passer avant la version finale.
