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
