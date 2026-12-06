# Audit de recherche RP, état de l'art 2025–2026 et feuille de route — VectTauri

> [!IMPORTANT]
> Ce document évalue de façon critique le rapport de recherche d'OpenCode ([VectTauri features and performance.md](file:///home/sam/Documents/vecttauri-research/reports/VectTauri%20features%20and%20performance.md) et ses [notes de recherche](file:///home/sam/Documents/vecttauri-research/research_notes/VectTauri%20features%20and%20performance/)), le croise avec l'état de l'art SillyTavern et IA (2025–2026) ainsi qu'avec l'implémentation réelle de VectTauri à `HEAD` (`026f7b39`), puis formalise 8 axes d'amélioration concrets et une feuille de route en 4 horizons optimisée pour le **Roleplay immersif long-cours (1 000 à 10 000+ messages)**.

---

## 1. Évaluation critique du rapport de recherche d'OpenCode

Le corpus produit par OpenCode ([VectTauri features and performance.md](file:///home/sam/Documents/vecttauri-research/reports/VectTauri%20features%20and%20performance.md), les 4 notes thématiques dans `research_notes/` et le bilan d'exécution [VectTauri travaux décembre 2026.md](file:///home/sam/Documents/vecttauri-research/reports/VectTauri%20travaux%20d%C3%A9cembre%202026.md)) constitue une base analytique solide sur l'infrastructure vectorielle et la performance système. Confronté au code source réel de VectTauri (`HEAD` `026f7b39`) et aux exigences du Roleplay long-cours, il présente toutefois des angles morts structurels importants.

### 1.1 Ce qui est pertinent et solidement étayé

1. **Priorisation « réparer avant d'optimiser »** : Le diagnostic initial d'OpenCode (rangs 1 à 5) était exact — sur le chemin `Standard`, les vecteurs absents ramenaient le score cosinus à `0`, la clé Qdrant n'était jamais lue, `transformers` échouait en 501 à la requête et les diagnostics pointaient vers un plugin Node inexistant. Mesurer la qualité RP tant que la recherche sémantique triait par ordre d'insertion n'avait aucun sens.
2. **Identification des goulots d'étranglement $O(N)$** : Le rapport a démontré chiffres à l'appui que la latence réelle provient des balayages complets de collection (100 requêtes de scroll sur 10 000 points pour `Summarizer Injection`, listings complets dans `StoryArc` et `Database Browser`) et de la séquentialité des bornes de réponse, et non d'une requête Qdrant pré-vectorisée (18–23 ms).
3. **Scepticisme méthodologique exemplaire sur la littérature** : La mise en garde contre l'incomparabilité des benchmarks (Zep oscillant entre `65.99`, `85.22` et `94.8 %` selon le harnais ; biais des rapports fournisseurs Chroma/Anthropic/SillyMemory) protège le projet contre des choix d'architecture fondés sur du marketing.
4. **Recommandations négatives justifiées (« Ce qu'il ne faut pas faire »)** : Refuser le cache sémantique sur les événements (risque de faux hits toxiques pour la cohérence RP), rejeter le cross-encoder reranker par défaut sur CPU/WebView, traiter la décroissance temporelle comme un terme de classement et *jamais* comme une suppression (`delete`), et privilégier WASM à WebGPU pour les petits encodeurs mono-requête (`12,2 ms` vs `173 ms`).
5. **Identification des manques cœur du RAG événementiel** : Absence de plafond strict en tokens (rang 16), perte du verbatim par `EventBase` (rang 17), incapacité à gérer les contradictions/supersessions (rang 18) et absence de harnais d'évaluation in-UI (rang 20).

### 1.2 Ce qui est incomplet, dépassé ou erroné par rapport au code réel (`HEAD` `026f7b39`)

| Angle mort / Écart | Constat dans les rapports OpenCode | Réalité vérifiée dans le codebase VectTauri (`HEAD`) | Impact sur l'analyse |
| :--- | :--- | :--- | :--- |
| **Méconnaissance des modules propres `src/features/vecttauri/`** | `ecosystem.md` (lignes 157, 161) et `VectTauri features and performance.md` raisonnent comme si VectTauri n'était qu'un portage mécanique de VectFox (285 fichiers identiques + 20 modifiés) sans tracker d'état ni épingle ni inspecteur. | VectTauri possède déjà **trois modules RP natifs** branchés dans [eventbase-reply.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-reply.js#L122-L133) : **Story State** ([story-state.js](file:///home/sam/Documents/VectTauri/src/features/vecttauri/story-state.js)), **Core Facts** ([eventbase-core-facts.js](file:///home/sam/Documents/VectTauri/src/features/vecttauri/eventbase-core-facts.js)) et **Last Retrieval Inspector** ([retrieval-inspector.js](file:///home/sam/Documents/VectTauri/src/features/vecttauri/retrieval-inspector.js)). | OpenCode propose d'ajouter des briques de suivi d'état courant ou d'inspecteur en ignorant qu'elles existent déjà, et omet d'auditer leurs défauts propres (ex. conflit entre `Story State` et vieux événements `EventBase`, scan `limit: 50000` dans `fetchCoreFacts`!). |
| **Dérive architecturale `core/` vs `src/` non signalée** | Les rapports supposent une base unifiée sous `src/`. | `src/features/vecttauri/` importe encore depuis les dossiers racine hérités `core/` et `backends/` ([story-state.js](file:///home/sam/Documents/VectTauri/src/features/vecttauri/story-state.js#L33-L42), [eventbase-core-facts.js](file:///home/sam/Documents/VectTauri/src/features/vecttauri/eventbase-core-facts.js#L18-L23)). Il existe même deux versions divergentes d'`eventbase-injection.js` : [core/eventbase-injection.js](file:///home/sam/Documents/VectTauri/core/eventbase-injection.js) (avec `formatCoreFactsBlock` et `_relativeTimeLabels`) et [src/features/eventbase/eventbase-injection.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-injection.js) (sans `_relativeTimeLabels`). | Risque élevé de bugs silencieux, de duplication de code hors couverture `eslint`/`knip` (limités à `src/**/*.js`), et d'incompatibilité lors des merges `vectfox`. |
| **Résolution erronée de la littérature RMM** | [long-context.md](file:///home/sam/Documents/vecttauri-research/research_notes/VectTauri%20features%20and%20performance/long-context.md#L96) déclare : *« The label "RMM" is ambiguous in the literature. I found no canonical paper titled "Recurrent Memory Module" »*. | L'acronyme canonique en mémoire conversationnelle 2025 est **Reflective Memory Management (RMM)** (*« In Prospect and Retrospect: Reflective Memory Management for Long-term Personalized Dialogue Agents »*, Tan et al., **ACL 2025**, `arXiv:2503.08026`), qui améliore de +10 % la précision sur LongMemEval via une réflexion prospective multi-granularité et une réflexion rétrospective par RL sur les citations. | OpenCode a manqué le mécanisme de **rétroaction sur utilité citée** (*Retrospective Reflection*), directement exploitable sur les traces de VectTauri. |
| **Statut obsolète de la Phase 0 et Phase 1** | Le rapport principal liste 21 leviers comme restant à faire. | Les 22 commits jusqu'à `026f7b39` ont déjà livré les rangs 1–5 (`de0d3630`, `7ff1d31b`, `e5471f22`, `d6a6e1df`), le cache d'embedding + single-flight (`eb8e65c6`, `bca46cd8`, `f9cb8e00`), la parallélisation des bornes (`0f7c7aa9`), le cap des pièces et batching StoryArc (`60595199`), la fenêtre en append (`4e50955b`), l'IDF non-bloquant (`4c97c804`), la pagination Database Browser (`9043d433`) et le filtre fenêtre récente du Summarizer (`ff9f35f2`). | La feuille de route doit repartir de `HEAD` (`026f7b39`) : notamment vérifier ce qui reste du rang 4 (édition sur Standard), du rang 6 (`StoryArc` liste toujours 50 000 points dans [story-arc-retrieval.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/story-arc-retrieval.js#L27), `Core Facts` dans [eventbase-core-facts.js](file:///home/sam/Documents/VectTauri/src/features/vecttauri/eventbase-core-facts.js#L63)), du rang 9 (`with_payload: true`) et du rang 14 (Prompt Caching sur le *chat principal*, pas seulement sur `LoreBase`). |
| **Angle mort sur le Prompt Caching du chat principal** | Le rang 14 ne traite le cache de prompt que sur l'appel **LoreBase Jev** (`9106eaf9`). | En RP long-cours (50k–128k tokens), le **prompt de génération principal** injecte à chaque tour 4 à 5 blocs dynamiques à `settings.depth` (`EventBase`, `Summarizer`, `Core Facts`, `Story State`, `LoreBase`), ce qui peut casser 90 % du KV-cache Anthropic/OpenAI/`llama.cpp` à chaque message. | L'économie potentielle sur le chat principal dépasse de loin les 23 620 tokens de l'appel LoreBase. |

### 1.3 Ce qui manque spécifiquement pour le Roleplay immersif long-cours (1 000 à 10 000+ messages)

Les notes d'OpenCode traitent la mémoire sous l'angle du **Question-Answering factuel** (LoCoMo, LongMemEval, FactConsolidation). Or le Roleplay immersif sur 1 000 à 10 000+ messages impose cinq contraintes propres que le QA factuel ignore :

1. **Asymétrie épistémique et Théorie de l'Esprit (`witnesses` / `known_by`)** : En RP multi-personnages ou à intrigues secrètes, un PNJ B ne doit *pas* recevoir dans son bloc mémoire un aveu ou une scène secrète survenue entre le joueur et le PNJ A en son absence. Sans filtrage épistémique, le LLM souffre de *fuite omnisciente* (*omniscient leakage*).
2. **Préservation de la voix, du style et des formulations exactes** : `EventBase` reformule tout en prose analytique à la 3e personne (`[dialogue_significant] Aria confesse...`). Sur 3 000 messages, le modèle perd les tics de langage, surnoms intimes, serments mot pour mot et sous-entendus émotionnels qui font l'immersion littéraire.
3. **Coexistence et cohérence de 5 couches d'injection simultanées** : VectTauri injecte potentiellement `<VectTauriCoreFacts>`, `<VectTauriStoryState>`, `EventBase` (ou `StoryArc`), `<VectFoxSummarizer>` et `<VectLorebook>`. Aucun mécanisme global d'allocation de budget en tokens ni de déduplication sémantique inter-couches n'arbitre entre elles.
4. **Dérive temporelle des états RP** : Un personnage guérit d'une blessure, perd une épée maudite ou passe de rival à allié. Le prompt d'extraction actuel d'EventBase (`item_lost`, `character_state_change`, `relationship_change`) enregistre l'événement mais ne marque *jamais* l'événement antérieur (`item_acquired`, ancienne blessure) comme périmé (`valid_to`), créant des « distracteurs quasi-exacts » que Chroma (2025) identifie comme la première cause d'hallucination.
5. **Ergonomie de branchement, swipe et curation humaine** : En RP, les joueurs rééditent, swipent, branchent (`/fork`) et corrigent les hallucinations de l'IA. L'extraction LLM est responsable de **52,9 %** des erreurs de mémoire ([EMNLP 2026](https://aclanthology.org/2026.emnlp-main.1042.pdf)), mais le `Chunk Visualizer` actuel ([chunk-visualizer.js](file:///home/sam/Documents/VectTauri/src/features/database-browser/chunk-visualizer.js)) reste un éditeur formulaire unitaire sans fusion, scission, supersession ni curation par lots.

---

## 2. Croisement avec l'état de l'art récent (2025–2026)

### 2.1 Écosystème SillyTavern dédié au RP et à la mémoire : briques manquantes dans VectTauri

En croisant les recherches externes et l'audit du code, le paysage 2025–2026 des extensions RP sur SillyTavern fait ressortir sept briques fonctionnelles et UX précises face à VectTauri :

| Extension / Famille | Modèle & Forces clés (2025–2026) | Ce que VectTauri couvre déjà | Briques UX / fonctionnelles manquantes à VectTauri |
| :--- | :--- | :--- | :--- |
| **Memory Books** (`aikohanasaki`, 337★) | Résumés de scène vers Lorebook, masquage de messages, hiérarchie *Memory → Clip → Topical Clip → Side Prompt → Consolidation (Arc/Chapter/Book) → Compaction*, filtres par personnage & Mode Narrateur. | Résumé événementiel (`EventBase`), masquage éphémère (`Ghosting`), état courant (`Story State` ≈ *Side Prompt*), épinglage (`Core Facts` ≈ *Clips*). | **Hiérarchie explicite Scène → Chapitre/Arc → Livre**, **filtres de présence par personnage** sur les mémoires, UX **Aperçu + Édition avant sauvegarde**, et **Compaction sémantique** (fusionner N vieux événements en 1 nœud de saga). |
| **Qvink Memory** (`MessageSummarize`, 171★) | Résume *chaque message individuellement* en deux paliers : rotation court terme (STM) + pool long terme épinglé (LTM) avec masquage automatique intégré. | `Summarizer Injection` (fenêtre glissante des N derniers événements) + `Core Facts` (épinglage). | **Granularité au message pour le court terme** sans surcoût d'extraction complète, et **indicateur visuel par message dans le chat** montrant ce qui est résumé/épinglé/ghosté. |
| **VectHare** (`Coneja-Chibi`) | Chunks bruts multi-granularité, **décroissance exponentielle** configurable (`0.5^(age/demi-vie)`, plancher `0.3`, option *temporally blind*), **activation conditionnelle** (émotions/mots-clés/réciprocité). | VectTauri a une décroissance sur `recency` (`halfLife = max(40, chatLength * 0.20)`), et `should_persist` comme équivalent partiel de *temporally blind*. | **Exemption explicite de décroissance sur événements épinglés/fondateurs** dans la formule Qdrant et **activation conditionnelle par lieu/casting actif**. |
| **VectFox** (amont `KritBlade`) | Schéma EventBase 1.4, StoryArc (graphe `story_links`, routeur 7 formes), LoreBase (dense+sparse+Jev), Entity-Lore, Agent Mode. | Parité complète sur le modèle de données et les algorithmes. | Aucune avance fonctionnelle de l'amont (hors déploiement Qdrant + plugin Node que VectTauri supprime à dessein). |
| **Trackers déterministes & LLM** (`mvu-helper`, `Chronicle`, `WorldTracker`) | `mvu-helper` (calcul JS déterministe d'inventaire/stats/dés) ; `Chronicle` (tableaux de relations + *Codex* PNJ) ; `WorldTracker` (mise à jour asynchrone + **verrouillage par champ et validation humaine ✓/✗**). | `Story State` suit Situation, PJ, Relations, Objets/Capacités, Objectifs en prose à puces (≤ 1 800 chars). | **Verrouillage granulaire par section ou ligne** dans `Story State` (aujourd'hui seul le verrou global existe), et **file d'approbation ✓/✗** avant d'écraser un état critique (ex. perte d'objet, mort de PNJ). |
| **DeepLore / DeepLore Enhanced** & **WorldsApart** (`siliconlotus`) | `DeepLore` connecte un **coffre Obsidian local** en lorebook dynamique assisté par IA + *Author's Notebook* persistant ; `WorldsApart` offre *SmartKeys* (normalisation diacritiques, 7× plus rapide) et un **Lorebook Studio / Key Lab** pour tester les déclencheurs sur de vrais chats. | `LoreBase` dépasse la recherche par mots-clés grâce à dense+sparse+Jev, et le `Query Tester` existe dans Diagnostics. | **Key Lab / banc de rejeu interactif** permettant de simuler l'activation LoreBase + EventBase sur n'importe quel tour historique du chat avec métriques de rappel. |
| **Guided Generations** (`Samueras`) | Contrôle dynamique de l'intention du tour suivant, injections contextuelles modulaires, correction de cap sans polluer l'historique. | Pas de couplage natif : VectTauri dépend uniquement du dernier message brut dans `buildSearchQuery`. | **Prise en compte des directives de scène / OOC** (exclure les commandes OOC du vecteur de requête ou les utiliser comme signal d'intention explicite dans le routeur StoryArc/Planner). |
| **Smart Context** (ex-Extras) | Extension historique de vectorisation de chat, officiellement abandonnée avec SillyTavern Extras (avril 2024). | Remplacé nativement par `EventBase` + `Standard`/`Qdrant`. | Enseignement clé : ne *jamais* dépendre d'un sidecar Python fragile externe ; si un moteur natif existe, il doit être **embarqué dans l'application Tauri**. |

> [!NOTE]
> **Constat stratégique sur l'écosystème** : Aucune extension SillyTavern existante ne combine à la fois **graphe événementiel (`StoryArc`)**, **état courant (`Story State`)**, **routage lorebook LLM (`LoreBase` + `Entity-Lore`)** et **zéro serveur externe**. C'est le créneau exact que VectTauri peut verrouiller sur TauriTavern.

### 2.2 Littérature scientifique IA (2024–2026) : enseignements transférables

1. **Graphes bi-temporels et invalidation d'arêtes — Zep / Graphiti (`arXiv:2501.13956`)** : Distingue deux axes temporels : `t_valid` / `t_invalid` (temps de validité dans l'histoire) et `t_created` / `t_expired` (temps d'enregistrement dans la base). Lorsqu'un fait nouveau contredit un fait ancien, l'ancien n'est *pas* supprimé : son intervalle `valid_to` est fermé. Indispensable pour le RP afin de pouvoir répondre aussi bien à *« Quelle arme porte-t-il maintenant ? »* qu'à *« Quelle épée portait-il avant la bataille du Pont ? »*.
2. **Graphe associatif + PageRank personnalisé — HippoRAG 2 (`arXiv:2502.14802`, 2025)** : Complète HippoRAG (`NeurIPS 2024`) en intégrant les nœuds de passages bruts dans le graphe d'entités et une sélection de graines par mémoire de reconnaissance (+7 pts sur tâches associatives multi-sauts sans perte factuelle). Pour VectTauri : montre que le graphe `story_links` doit lier non seulement des événements abstraits mais aussi des **nœuds de passages/entités**, et que l'expansion bornée à 1–2 sauts côté client depuis les graines top-k est la bonne approximation légère sans PageRank serveur.
3. **Notes évolutives et mise à jour explicite — A-MEM (`arXiv:2502.12110`, NeurIPS 2025) & Mem0 (`arXiv:2504.19413`, 2025)** : A-MEM réécrit le contexte des voisins lors de l'insertion (*memory evolution*), mais souffre d'un taux d'échec de **54,3 %** sur le rappel temporel (EMNLP 2026) et de propagation d'erreurs si le lien LLM hallucine. Mem0 force une opération typée `ADD / UPDATE / DELETE / NOOP` face aux plus proches voisins, économisant > 90 % de tokens par rapport au contexte complet tout en perdant sur les tâches denses (RULER, ∞-Bench) car l'extraction jette le texte brut. **Leçon pour VectTauri** : adopter le `ADD / UPDATE / SUPERSEDE / NOOP` *uniquement* avec pointeur de provenance (`supersedes`, jamais de suppression destructive) et conserver l'accès au texte brut.
4. **Consolidation hiérarchique et *Dreaming* — RAPTOR (`arXiv:2401.18059`), H-MEM (`arXiv:2507.22925`, EACL 2026) & MindMemOS (`arXiv:2608.12428`, 2026)** :
   - **H-MEM** prouve qu'une hiérarchie à 4 niveaux (*Domain → Category → Memory Trace → Episode*) avec routage par index positionnel gagne **+14,98 F1** en moyenne et **+21,25 F1** en multi-sauts sur LoCoMo par rapport à une recherche vectorielle plate.
   - **MindMemOS** mesure isolément l'effet du *dreaming* hors-ligne (fusion de doublons + résolution de conflits avec provenance) sur MemoryAgentBench FactConsolidation : la précision globale monte de `0.377 → 0.459` (+8,2 pts absolus) tout en archivant ~20 % des mémoires redondantes.
5. **Gestion réflexive de la mémoire — RMM (`arXiv:2503.08026`, ACL 2025)** : Combine une *Prospective Reflection* (segmentation dynamique multi-granularité) et une *Retrospective Reflection* (boucle d'utilité sur les mémoires réellement citées dans la réponse générée, +10 % sur LongMemEval). Directement transposable dans VectTauri sans entraînement RL en comptabilisant le taux de citation/utilité (`hits_useful / retrievals`, comme ReMe `arXiv:2512.10696`) pour guider la rétrogradation ou l'archivage des distracteurs.
6. **Benchmarks et défaillances spécifiques au Roleplay — PersonaMem-v2 (`arXiv:2512.06688`), RoleMRC (`arXiv:2502.11387`, ACL 2025), MDRP (`arXiv:2603.19313`, 2026)** :
   - **PersonaMem-v2** teste la mémoire des préférences *implicites* (indices glissés incidemment dans le dialogue) jusqu'à 128k tokens.
   - **RoleMRC** évalue finement la cohérence de rôle multi-tours sur 5 axes : Personnalité, Hallucination, Valeurs, Stabilité et **Mémoire / Limites cognitives**.
   - **MDRP** (*Memory-Driven Role-Playing*, 2026) formalise 4 étapes critiques — *Anchoring, Recalling, Bounding, Enacting* — et montre que les LLM échouent fréquemment à respecter les frontières épistémiques (*Bounding*) sans ancrage explicite des connaissances du personnage.
7. **Context Rot, Lost in the Middle et KV Prompt Caching (2024–2026)** :
   - **Lost in the Middle** ([arXiv:2307.03172](https://arxiv.org/abs/2307.03172), TACL 2024) et **Context Length Alone Hurts LLM Performance** ([arXiv:2510.05381](https://arxiv.org/abs/2510.05381), EMNLP 2025) + **NoLiMa** ([arXiv:2502.05167](https://arxiv.org/abs/2502.05167), ICML 2025) montrent que la performance chute drastiquement au milieu du contexte et dès 32k tokens sur la recherche non-lexicale.
   - **Context Rot** (Chroma, 2025) démontre qu'un prompt focalisé de ~300 tokens surpasse un historique complet de ~113k tokens et qu'un seul distracteur sémantiquement proche dégrade la réponse.
   - **KV Prompt Caching** : Anthropic (`cache_control`, lookback 20 blocs, reads à 0,1×, *mid-conversation system messages*), OpenAI (préfixe exact ≥ 1 024 tokens, compaction append-only) et `llama.cpp` (`--cache-ram`, `--ctx-checkpoints`, réutilisation de slot) imposent tous la même loi physique : **toute mutation avant le point de coupure invalide 100 % du KV-cache en aval**.

---

## 3. Conception des 8 axes d'amélioration ancrés dans VectTauri

Les axes ci-dessous s'intègrent directement dans les modules existants de VectTauri ([eventbase-schema.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-schema.js), [eventbase-reply.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-reply.js), [eventbase-retrieval.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-retrieval.js), [eventbase-injection.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-injection.js), [story-state.js](file:///home/sam/Documents/VectTauri/src/features/vecttauri/story-state.js), [eventbase-core-facts.js](file:///home/sam/Documents/VectTauri/src/features/vecttauri/eventbase-core-facts.js), [entity-lore-core.js](file:///home/sam/Documents/VectTauri/src/features/entity-lore/entity-lore-core.js), [builtin-similharity.js](file:///home/sam/Documents/VectTauri/src/features/vector-backend/builtin-similharity.js)).

### Axe 1 : Budget & plafond strict de tokens + ordonnancement anti-« Lost in the Middle »

**Problème actuel dans le code** :
- [eventbase-injection.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-injection.js#L5-L7) indique explicitement : *« No hard character budget is enforced — Top-K and retrieval filters control payload size »*. Avec `StoryArc`, `MAX_BLOCK_LINES = 40` atteint ~10 000 tokens ([story-arc-core.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/story-arc-core.js#L116)).
- Parallèlement, [eventbase-reply.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-reply.js#L125-L129) injecte **quatre slots séparés** à la même position/profondeur (`settings.position`, `settings.depth`) sans coordination : `CORE_FACTS_PROMPT_TAG`, `STORY_STATE_PROMPT_TAG`, `EVENTBASE_PROMPT_TAG` et `SUMMARIZER_PROMPT_TAG`, auxquels s'ajoute `<VectLorebook>` via `armScan` ([lorebase-delivery-core.js](file:///home/sam/Documents/VectTauri/src/features/lorebase/lorebase-delivery-core.js#L135-L170)).

**Architecture proposée** :
1. **Allocateur de budget global (« de l'extérieur vers l'intérieur »)** dans un module purement fonctionnel `src/features/vecttauri/memory-budget.js` :
   - Partir de la fenêtre effective du modèle (`context_size - max_output_tokens - system_overhead - recent_chat_floor`).
   - Plafonner le **budget mémoire total** à une fonction sous-linéaire (ex. `min(3500, max(600, round(contextSize * 0.08)))` tokens — configurable), puis répartir par enveloppes prioritaires garanties :
     1. `Core Facts` (immuable, ~15–20 % max du budget mémoire) ;
     2. `Story State` (état présent, déjà borné à `story_state_max_chars`, ~20 %) ;
     3. `LoreBase` (`loreBudgetOf`, ~25 %) ;
     4. `EventBase / StoryArc` (~25–30 %, troncature par score `_finalScore` et dégradation automatique `densetext → summaryonly → storyLine` si l'enveloppe est serrée !) ;
     5. `Summarizer` (dernier filet avant la fenêtre brute, ~10–15 %).
   - Utiliser `tokenCount` via l'API de comptage SillyTavern (ou l'estimateur déjà utilisé par `LoreBase` dans `estimatedTokens`, plutôt que `chars / 4` qui sous-estime le CJK d'un facteur 2–3×).
2. **Ordonnancement anti-« Lost in the Middle »** :
   - Ne jamais laisser un gros bloc de souvenirs éparpillé au milieu de l'historique brut.
   - **Zone Primauté (début du prompt / système)** : `Core Facts` + `LoreBase` permanent (faits stables du monde/personnage, cacheables).
   - **Zone Réciprocité / Récence (fin du contexte, `depth = 2` ou `depth = 1`)** : regrouper les blocs dynamiques dans un ordre fixe à haute saillance sur les bords :
     1. Résumé récent (`Summarizer`) + Événements rappelés (`EventBase` / `StoryArc`), triés chronologiquement du plus ancien au plus récent, mais en plaçant l'événement de rang `context_relevance_rank = 1` ou un bref en-tête de synthèse en ouverture/fermeture selon le mode.
     2. Tout à la fin de l'injection mémoire (le plus proche du tour courant de l'utilisateur) : `<VectTauriStoryState>` (*la vérité présente prévaut sur le passé*).

### Axe 2 : Préservation du Prompt Caching KV (Anthropic, OpenAI, OpenRouter, `llama.cpp`)

**Problème actuel dans le code** :
- VectTauri mesure déjà le taux de cache sur le *pick LoreBase* (`9106eaf9`), et `applyGhosting` ([summarizer-injection.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/summarizer-injection.js#L283-L316)) dispose d'un `eventbase_ghost_batch_size` très pertinent pour figer le début de la fenêtre de chat brute.
- En revanche, sur le **prompt principal de génération RP**, `EventBase`, `Summarizer`, `Story State` et `LoreBase` sont réinjectés à `settings.depth` (souvent `depth = 2` ou `4`) avec un contenu qui change **à chaque tour**, invalidant le KV-cache sur toute la queue du prompt et provoquant une ré-évaluation systématique dans `llama.cpp` ou une perte de remise `0.1×` chez Anthropic/OpenAI. De plus, si `Story State` ou `Core Facts` est placé en position système/haut (depth élevé) et modifié tous les `story_state_update_every` tours, toute la conversation est ré-invalidée lors de la mise à jour.

**Architecture proposée (Stratégie 3 zones « Append-Only & Époques stables »)** :

```mermaid
flowchart TB
    Z1["Zone 1 — Préfixe Statique Cacheable (0% mutation par tour)<br/>System Prompt + Character Card + Core Facts (mis en cache tant que non ré-épinglé)<br/>+ LoreBase entries stables triées déterministement par UID"]
    Z2["Zone 2 — Historique Brut Append-Only<br/>Messages anciens figés (ghosting uniquement par batch aligné sur expiration TTL)<br/>+ Messages récents N..T"]
    Z3["Zone 3 — Queue Volatile (Append-Only à depth 0..1)<br/>1. EventBase / StoryArc + LoreBase dynamique (sans timestamp courant)<br/>2. Story State (figé par époque de K tours)<br/>3. Dernier message utilisateur"]
    Z1 --> Z2 --> Z3
```

1. **Séparation stricte Statique vs Dynamique** :
   - Déplacer `Core Facts` et les entrées constantes de `LoreBase` dans la **Zone 1** (haut du prompt, avant les messages du chat), triés par identifiant déterministe (`timeline_sort_key` / `uid`) pour garantir une **stabilité octet pour octet**. Tant que l'utilisateur n'épingle pas un nouvel événement, le préfixe est 100 % réutilisé.
   - Placer `Story State`, `EventBase` et le `LoreBase` dynamique à **`depth = 0` ou `depth = 1`** (juste avant le dernier message utilisateur, en Zone 3). Ainsi, 95 % à 99 % de la conversation (Zones 1 + 2) reste un préfixe **strictement identique d'un tour à l'autre** (hit KV-cache maximal sur Anthropic, OpenAI et `llama.cpp` `--ctx-checkpoints`).
   - Sur les modèles Anthropic supportant les *mid-conversation system messages*, exposer une option d'injection en `role: "system"` juste avant le dernier tour utilisateur (ce qui préserve l'autorité système sans casser le préfixe).
2. **Stabilité par époque (*Epoch Pinning*) sur les blocs mémoire** :
   - Dans `EventBase`, ne jamais injecter d'horodatage courant (`Date.now()`) ni de champ volatile comme `time_ago` recalculé à la seconde près dans le préfixe.
   - Ajouter un mode optionnel **Cache-Friendly Retrieval Lock (`eventbase_cache_epoch_turns`)** : pendant $K$ tours (ex. 3–5 tours, alignés sur `story_state_update_every`) ou lors d'un **swipe/régénération**, réutiliser exactement la même liste sérialisée d'événements tant que le sujet de la scène n'a pas divergé (détecté par similarité cosinus entre la requête $t$ et la requête de l'époque $< \theta_{\text{drift}}$). Lors d'un swipe, la régénération obtient **100 % de hit KV-cache** sur toute la mémoire !
3. **Ghosting intelligent aligné sur le TTL** :
   - Conserver le `batchSize` de `applyGhosting`, mais journaliser/synchroniser le déclenchement du prochain batch de ghosting si `Date.now() - lastGenerationAt > cacheTtlMs` (ex. 5 min Anthropic, 30 min OpenAI) afin d'effectuer la purge *quand le cache distant a déjà expiré*, rendant l'invalidation gratuite.

### Axe 3 : Ancrage Verbatim hybride (`key_quotes` + résolution directe des messages bruts)

**Problème actuel dans le code** :
- `EventBase` n'extrait que des résumés abstraits (`summary`, `cause`, `result`) dans [prompts-i18n.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/prompts-i18n.js#L722-L735). Aucune citation exacte ni référence au texte original n'est restituée dans [eventbase-injection.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-injection.js#L35-L60).
- En RP long-cours, dès que les messages anciens sortent de la fenêtre brute (ou sont ghostés), l'IA oublie les répliques cultes, les surnoms exacts, les clauses d'un serment ou le ton d'une lettre.

**Architecture proposée (Double ancrage léger sans exploser le stockage)** :
1. **Extension non-cassante du schéma (`EVENTBASE_SCHEMA_VERSION = 1.5`) — champ `key_quotes`** :
   - Ajouter dans le prompt d'extraction d'EventBase ([prompts-i18n.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/prompts-i18n.js)) un champ optionnel `key_quotes: string[]` (0 à 2 citations courtes verbatim ≤ 120 caractères chacune, extraites uniquement si une phrase exacte porte un serment, un surnom, un indice littéral ou une réplique marquante).
   - Inclure `key_quotes` dans `buildEmbedText` (ou uniquement dans le payload + injection JSON/densetext) pour permettre au BM25 de matcher les mots exacts du dialogue.
2. **Résolution verbatim à la volée depuis `source_window_start..source_window_end` (zéro duplication vectorielle)** :
   - Chaque `EventRecord` connaît déjà sa fenêtre source exacte (`source_window_start`, `source_window_end`).
   - Pour les **top-1 à top-2 événements les plus pertinents** (`_contextRelevanceRank <= 2`) ou lorsque le routeur StoryArc détecte `first_time` / `last_time` / `dialogue_significant` / une question citant un propos, VectTauri peut résoudre directement les messages bruts correspondants depuis le chat SillyTavern (`chatMessages().slice(source_window_start, source_window_end + 1)` — déjà en mémoire pour le chat actif, ou stockés en local dans `redb`/IndexedDB pour les archives) et injecter un court extrait `<verbatim_anchor>` (borné à ex. 250 tokens) **à côté** de l'événement synthétique.
   - **Avantage majeur** : aucun coût d'embedding supplémentaire sur tous les messages bruts par défaut, tout en offrant un rappel mot pour mot sur demande ou sur les top-hits. En complément optionnel (Horizon 2/3), une collection secondaire `raw_messages` dans le backend local `redb`/Rust couvre le cas où le texte recherché n'aurait produit aucun événement EventBase (ex. détail anodin devenu soudainement crucial).

### Axe 4 : Supersession bi-temporelle et mutation d'état RP

**Problème actuel dans le code** :
- `EventBase` est strictement *append-only* par fenêtre (sauf ré-extraction explicite d'une même fenêtre dans `eventbase-window-replacement-core.js` et `eventbase-compaction-core.js`).
- Si l'événement #42 dit `item_acquired: "Aria obtient la dague d'obsidienne"` et l'événement #610 dit `item_lost: "La dague d'obsidienne est brisée dans le gouffre"`, une recherche sémantique sur « dague d'obsidienne » remonte les deux avec des scores proches. Pire, si l'événement #42 a une importance `8` et `should_persist: true`, il peut surclasser #610 ou induire le LLM en erreur.
- `Story State` ([story-state.js](file:///home/sam/Documents/VectTauri/src/features/vecttauri/story-state.js)) atténue ce problème pour les faits globaux récents, mais il est limité à 1 800 caractères et ne peut pas contenir tous les états secondaires (centaines d'objets, blessures passées, secrets révélés, PNJ mineurs).

**Architecture proposée (Inspirée de Zep/Graphiti + MindMemOS)** :
1. **Champs bi-temporels et de lignage dans le payload EventBase (v1.5)** :
   - `valid_from_msg`: entier (`source_window_start` par défaut).
   - `valid_to_msg`: `number | null` (`null` = toujours actif ; rempli avec le `source_window_start` de l'événement qui l'invalide lorsqu'une mutation est détectée).
   - `superseded_by`: `string | null` (`event_id` du successeur).
   - `supersedes`: `string[]` (`event_id` des prédécesseurs contredits ou résolus).
   - `state_domain`: enum léger optionnel (`inventory | injury_status | relationship | secret | location | quest_status | none`).
   - *Règle d'or* : **ne jamais supprimer (`delete`)** un événement supplanté. Il reste archivable et interrogeable sur une requête historique (*« Quand as-tu perdu la dague ? »*, forme `first_time` / `chain`).
2. **Passe de réconciliation légère à l'écriture et hors-ligne (*Dreaming*)** :
   - **À l'ingestion (`onWrite`)** : uniquement lorsque l'extracteur émet un événement de type mutateur (`item_lost`, `character_state_change`, `relationship_change`, `faction_change`, `revelation`, `death`, `promise_or_oath` résolu), effectuer une requête vectorielle ciblée (`topK = 5`, filtre sur le même personnage/objet) pour trouver d'éventuels événements actifs (`valid_to_msg == null`) antérieurs. Un mini-appel JSON demande au LLM : `NOOP` ou `SUPERSEDE(old_event_id, reason)`.
   - **En arrière-plan (*Idle Dreaming*)** : réconcilier périodiquement les clusters d'événements contradictoires ou redondants et mettre à jour `valid_to_msg` + `superseded_by` via `writeStoredFields` sans ré-embedder.
3. **Filtrage et étiquetage à l'injection** :
   - Sur le chemin normal (`EventBase` et `StoryArc` forme `current`), filtrer ou fortement pénaliser (`×0.2`) les événements dont `valid_to_msg != null`, ou les préfixer explicitement `[HISTORICAL / SUPERSEDED at msg #610]` s'ils sont appelés par une requête de type `why`/`chain`/`first_time`.
   - Synchroniser `Story State` et `Entity-Lore` ([entity-lore-prompts.js](file:///home/sam/Documents/VectTauri/src/features/entity-lore/entity-lore-prompts.js#L216-L217) le demande déjà en texte libre !) sur ces événements de supersession pour éviter qu'une fiche PNJ ou `Story State` ne contredise `EventBase`.

### Axe 5 : Filtrage épistémique / Théorie de l'Esprit par personnage (`witnesses` / `known_by`)

**Problème actuel dans le code** :
- Le schéma EventBase actuel ([eventbase-schema.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-schema.js#L287)) ne stocke qu'un champ plat `characters` (« les personnes dans l'événement »).
- Il ne distingue pas : qui était *physiquement présent / témoin* (`witnesses`), qui *détient l'information* (`known_by`), qui en est simplement le *sujet mentionné* (`about_characters`), et si l'événement est *privé/secret* (`visibility: public | private | secret`).
- En RP multi-personnages (group chats SillyTavern ou cartes multi-PNJ), lorsque le joueur parle seul à Lyra d'un complot monté par Vane, et passe ensuite dans une scène avec Kael, `EventBase` (et `Entity-Lore`) remonte le complot dans le contexte de Kael sans indiquer que Kael n'en sait rien.

**Architecture proposée (Inspirée de Memory Books + MDRP/RoleMRC)** :
1. **Enrichissement épistémique dans EventBase** :
   - Ajouter deux champs optionnels au schéma et au prompt d'extraction :
     - `witnesses`: liste des personnages présents ou ayant directement appris le fait dans l'extrait (par défaut, égal à `characters` pour compatibilité ascendante si absent).
     - `epistemic_scope`: `'public' | 'private' | 'secret'` (déduit par l'extracteur : une discussion à huis clos, une pensée interne, un journal intime ou un meurtre caché = `private`/`secret`).
   - Ajouter une **propagation épistémique** lors d'un événement `revelation` ou `dialogue_significant` : si A révèle à B le secret S (`supersedes` / `reveals` sur S), ajouter B à `known_by` de l'événement S (via `writeStoredFields`, sans ré-embedding).
2. **Filtrage / Partitionnement à la récupération (`retrieveEvents`)** :
   - Détecter les interlocuteurs actifs de la scène courante (via `group` SillyTavern / `character` actif + personnages nommés dans les `N` derniers tours + `Story State` section `SITUATION`).
   - Lorsqu'un mode **« Epistemic Guard (Strict / Tagged) »** est activé :
     - **Mode Strict (group chat ou scène mono-PNJ isolée)** : exclure les événements `private`/`secret` dont le PNJ actif n'est pas dans `witnesses ∪ known_by` (sauf en mode Narrateur omniscient).
     - **Mode Tagged (recommandé par défaut pour cartes complexes)** : conserver l'événement s'il est utile à la cohérence narrative globale du maître du jeu, mais injecter une balise explicite dans le bloc : `known_by: [Aria, Vane] (Kael DOES NOT KNOW THIS)` et ajouter en en-tête d'injection une règle de *Bounding* (MDRP) : *« Never let a character act on or reference an event if their name is not in known_by »*.
3. **Extension à `Entity-Lore` et `LoreBase`** :
   - Permettre dans [entity-lore-prompts.js](file:///home/sam/Documents/VectTauri/src/features/entity-lore/entity-lore-prompts.js) de générer un bloc `[Public vs Secret Knowledge]` sur la fiche PNJ ou d'annoter les souvenirs privés.

### Axe 6 : Consolidation hiérarchique Scène → Chapitre/Arc → Saga & Curation humaine ergonomique

**Problème actuel dans le code** :
- `StoryArc` possède déjà un graphe de liens (`continues`, `caused_by`, `reveals`) et des noms de fils (`thread`) dans `story_links`, mais aucun **nœud résumé d'arc/saga** n'est matérialisé au-dessus des événements unitaires. Résultat : sur une question globale (`bigger_plot` ou `why` sur 3 000 messages), `StoryArc` doit lister toute la collection (`LIST_WHOLE_COLLECTION = 50000`) et tronquer à 40 lignes (`MAX_BLOCK_LINES = 40`).
- Côté UI, le `Chunk Visualizer` ([chunk-visualizer.js](file:///home/sam/Documents/VectTauri/src/features/database-browser/chunk-visualizer.js)) permet d'éditer un événement à la fois, de supprimer en masse ou d'épingler (`isEventPinned`). Il manque toutes les opérations de curation narrative nécessaires sur 1 000–10 000 messages : fusionner des doublons, scinder un événement composite, promouvoir vers `Core Facts`, marquer comme obsolète (`superseded`), et éditer les liens/fils visuellement.

**Architecture proposée** :
1. **Nœuds hiérarchiques à 3 niveaux (RAPTOR / H-MEM adapté au graphe existant)** :
   - **Niveau 0 — Événements (Scène)** : Granularité actuelle d'EventBase (`record_level: 'event'`).
   - **Niveau 1 — Chapitres / Arcs (`record_level: 'arc'`)** : Construits périodiquement (tous les 50–100 messages ou par regroupement d'un `thread` StoryArc ayant ≥ 5 événements) par un appel LLM qui synthétise les événements constituants en un résumé d'arc structuré (`summary`, `key_turning_points`, `resolved_threads`, `child_event_ids`, `msg_range: [start, end]`).
   - **Niveau 2 — Sagas (`record_level: 'saga'`)** : Synthèse macroscopique regroupant 3–5 Arcs (pour les chats de 2 000 à 10 000+ messages).
   - **Routage par forme** : Quand `StoryArc` détecte `bigger_plot` ou `why` à grande échelle, interroger d'abord les nœuds `arc`/`saga`, puis ne déplier (`drill-down`) que les événements enfants pertinents. Tous les nœuds supérieurs restent **régénérables** depuis les événements feuilles (jamais destructifs).
2. **Ergonomie de curation dans le Database Browser (`Chunk Visualizer` v2)** :
   - **Actions rapides en ligne** : boutons `Pin to Core Facts`, `Mark Superseded`, `Edit Story Links`, `View Source Messages` (affiche les messages bruts `source_window_start..end`).
   - **Opérations multi-sélection avec Aperçu + Undo** (inspiré de `CharMemory` & `Memory Books`) :
     - **Fusionner (Merge)** : sélectionner 2 à 5 événements redondants → aperçu d'un événement fusionné proposé par LLM (ou concaténation éditable) → les anciens passent en `superseded` (réversible).
     - **Consolider en Arc** : sélectionner un ensemble d'événements → créer un nœud `arc` de Niveau 1.
     - **Diff / Journal d'audit** : conserver un historique local des N dernières opérations de curation pour permettre un `Undo` en 1 clic.

### Axe 7 : Harnais d'évaluation RP reproductible in-UI

**Problème actuel dans le code** :
- VectTauri possède déjà les briques techniques d'observabilité : `Last Retrieval Inspector` ([retrieval-inspector.js](file:///home/sam/Documents/VectTauri/src/features/vecttauri/retrieval-inspector.js)), le mode comparaison `native vs JS` (`_logRerankComparison` dans [eventbase-retrieval.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/eventbase-retrieval.js#L484-L539)), `Diagnostics` et `Query Tester`.
- Mais comme le souligne OpenCode (`ecosystem.md` ligne 149), **rien dans l'UI ne permet à l'utilisateur de mesurer objectivement la qualité de rappel sur son propre chat** lorsqu'il change un réglage (poids RRF, `k=2` vs `k=60`, modèle d'embedding, `StoryArc` vs `AgentMode`, activation de la supersession).

**Architecture proposée (`RP Recall Lab` dans Diagnostics / Last Retrieval)** :
1. **Mode Rejeu déterministe (zéro coût LLM de génération)** :
   - Permet de constituer un mini-jeu de test directement depuis le chat ouvert (ou exportable en JSON) :
     - **20 à 50 sondes auto-générées ou annotées** réparties en 4 catégories (alignées sur LongMemEval, FactConsolidation et RoleMRC) :
       1. *Rappel factuel / multi-saut* (requête historique → `gold_event_ids` attendus) ;
       2. *Mutation d'état / Contradiction* (vérifier que l'événement le plus récent bat l'événement `superseded` dans le top-K) ;
       3. *Frontière épistémique* (vérifier qu'un secret non connu du PNJ cible est filtré ou tagué) ;
       4. *Abstention / Hors-sujet* (vérifier qu'un tour banal ne déclenche pas de faux positifs au-dessus du seuil).
   - **Exécution in-UI en un clic** : rejoue `retrieveEvents` / `retrieveStoryRecipeEvents` en mode `dryRun` sur les vecteurs déjà stockés et calcule en < 5 secondes : **Recall@K**, **MRR** (Mean Reciprocal Rank), **Taux d'obsolescence** (% de faits supplantés injectés à tort), **Taux de fuite épistémique**, **Budget tokens moyen injecté** et **Latence P50/P95**.
   - **Comparateur A/B intégré** : sauvegarde un *snapshot* de score « Avant » (ex. `RRF k=60`) et affiche le delta « Après » (ex. `RRF k=2` ou activation de la supersession) directement dans l'onglet Diagnostics.

### Axe 8 : Opportunité stratégique propre à TauriTavern (Rust) — Backend vectoriel hybride embarqué sans Qdrant externe

**Problème actuel dans le code** :
- Comme vérifié par `rg -n "vector_backend"` dans le code source :
  - `LoreBase` exige `vector_backend === 'qdrant'` ([lorebase-switch.js](file:///home/sam/Documents/VectTauri/src/features/lorebase/lorebase-switch.js#L32), [lorebase-vectors.js](file:///home/sam/Documents/VectTauri/src/features/lorebase/lorebase-vectors.js#L464)).
  - `StoryArc` exige `vector_backend === 'qdrant'` ([story-arc-core.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/story-arc-core.js#L166), [story-arc-links.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/story-arc-links.js#L322)).
  - `Entity-Lore` dépend de `LoreBase` et `StoryArc`, donc exige Qdrant ([entity-lore-core.js](file:///home/sam/Documents/VectTauri/src/features/entity-lore/entity-lore-core.js#L156)).
  - `Agent Mode` exige `vector_backend === 'qdrant'` ([agentic-retrieval.js](file:///home/sam/Documents/VectTauri/src/features/eventbase/agentic-retrieval.js#L92)).
- Résultat : sans installer Docker/Qdrant local ou créer un compte Qdrant Cloud, **les 4 fonctionnalités phares de VectTauri sont totalement bloquées**.
- Or, TauriTavern embarque déjà un backend Rust (`redb` + embeddings `candle`) exposé via `/api/vector/*` ([builtin-similharity.js](file:///home/sam/Documents/VectTauri/src/features/vector-backend/builtin-similharity.js#L6-L9)), et le transport shim WebView (`builtin-transport.js` + `builtin-qdrant.js`) reproduit déjà en JS tout le protocole REST de Qdrant !

**Architecture proposée (Compatibilité WebView préservée + Backend natif Rust hybride optionnel)** :

```mermaid
flowchart LR
    UI["Extension VectTauri (WebView)<br/>EventBase / StoryArc / LoreBase / Entity-Lore / AgentMode"]
    UI -->|"Mode 1: Externe"| QEXT["Qdrant Local / Cloud<br/>(via builtin-qdrant.js REST)"]
    UI -->|"Mode 2: Fallback pur WebView"| WASM["IndexedDB + WASM<br/>(si hôte sans backend natif)"]
    UI -->|"Mode 3: Natif TauriTavern (Recommandé)"| IPC["Bridge /api/vector-hybrid/* ou IPC Tauri"]
    IPC --> RUST["Moteur Rust Embarqué dans TauriTavern<br/>Option A: qdrant-edge (EdgeShard + BM25 + HNSW)<br/>Option B: sqlite-vec + FTS5 + RRF (ou USearch + Tantivy/bm25)"]
    RUST --> EMB["Embeddings locaux multi-threads<br/>candle / ort (ONNX Runtime Rust)"]
```

1. **Analyse des options Rust embarquées dans Tauri (vérifiées 2025–2026)** :
   - **Option A — `qdrant-edge` (Recommandée à moyen/long terme)** : Crate Rust officiel de Qdrant (`EdgeShard`) fonctionnant en processus dans Tauri sans serveur ni Docker. Il supporte nativement vecteurs denses, vecteurs creux (sparse), **index full-text BM25 sur payload**, filtrage par payload (donc `valid_to_msg`, `witnesses`, `importance`, `source_window_end`), requêtes hybrides RRF, et synchronisation optionnelle vers Qdrant Cloud. Il implémente *exactement* les primitives de [builtin-qdrant.js](file:///home/sam/Documents/VectTauri/src/features/vector-backend/builtin-qdrant.js) avec le même contrat de données !
   - **Option B — `sqlite-vec` + `SQLite FTS5` + RRF en Rust** : Stockage mono-fichier transactionnel (zéro gestion de dossiers d'index séparés, sauvegardes triviales, jointures relationnelles directes pour le graphe `story_links`, la supersession bi-temporelle et les métadonnées). Idéal de 1 000 à 50 000+ événements RP (recherche exacte très rapide en mémoire à cette échelle, FTS5 natif pour BM25).
   - **Option C — `USearch` (HNSW mmap C++/Rust) + `bm25` / `Tantivy`** : Plus rapide au-delà de 100k–1M vecteurs mais nécessite d'assembler soi-même le stockage des payloads et la cohérence transactionnelle.
2. **Stratégie de compatibilité en 2 paliers (zéro rupture WebView/VectFox)** :
   - **Palier intermédiaire immédiat (100 % côté extension WebView, sans toucher à Rust)** : étendre l'adaptateur `VectorBackend` pour permettre à `Standard` (ou un mode `builtin-hybrid` adossé à `redb`/IndexedDB + `bm25-scorer.js` existant) de supporter `listChunks`, les filtres métadonnées, les vecteurs nommés simulés et le `hybridQuery` côté client. À l'échelle d'un chat RP (< 10 000 événements, soit quelques Mo), la recherche hybride en mémoire/WebWorker débloque déjà `StoryArc`, `LoreBase`, `Entity-Lore` et `AgentMode` sans Qdrant !
   - **Palier natif Tauri/Rust (`qdrant-edge` ou `sqlite-vec + FTS5`)** : exposer dans TauriTavern un namespace REST local (ex. `/api/vector-hybrid/*` ou commande `invoke`) détecté automatiquement par capacité via `window.__TAURITAVERN__` / sonde `/health`. Lorsqu'il est présent, VectTauri bascule vers ce backend natif zéro-config ; sinon il reste 100 % compatible avec Qdrant Local/Cloud et avec le fallback WebView.
   - **Bonus sidecar ONNX (`ort` en Rust)** : déplacer l'inférence d'embeddings locaux (ex. `bge-m3` ou `Qwen3-Embedding-0.6B` quantifié) hors du thread unique WebView vers Rust `ort` (multi-cœurs + Metal/CUDA/CoreML, modèle résident entre rechargements de page).

---

## 4. Feuille de route priorisée en 4 horizons

L'évaluation ci-dessous part de l'état exact `HEAD` (`026f7b39`). La compatibilité avec les merges amont `vectfox` repose sur une règle stricte : **ne pas modifier les ~285 fichiers partagés de logique amont quand l'extension peut vivre dans `src/features/vecttauri/` ou derrière des interfaces stables (`VectorBackend`, `eventbase-reply.js`)**.

| Horizon | Axe / Chantier | Effort | Coût Tokens / Latence | Impact compatibilité merges `vectfox` | Justification & Périmètre exact |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **H0 — Reprises immédiates** | **H0.1 Consolidation `core/` vs `src/`** | Faible (1–2 j) | Neutre (`0` token, `0` ms) | **Positif** (nettoie la dette du fork) | Unifier `core/eventbase-injection.js` (qui porte `formatCoreFactsBlock` et `_relativeTimeLabels`) avec `src/features/eventbase/eventbase-injection.js` ; migrer les imports de `src/features/vecttauri/{story-state,eventbase-core-facts,retrieval-inspector}.js` hors de `core/` et `backends/` pour passer sous `eslint`/`knip`/`dependency-cruiser`. |
| **H0 — Reprises immédiates** | **H0.2 Suppression des derniers scans $O(N)$** | Faible (2–3 j) | **Très favorable** (−95 % requêtes Qdrant en StoryArc / Core Facts) | **Moyen** (touche `story-arc-retrieval.js`, `eventbase-core-facts.js`, `eventbase-workflow.js`) | Appliquer le pattern de `ff9f35f2` aux 3 balayages restants : `fetchCoreFacts` (requête ciblée par IDs/hashes épinglés au lieu de `limit: 50000`), `listStoryEvents` (filtre payload / cache incrémental par collection), et listings de hash sur collection *trimmed*. |
| **H0 — Reprises immédiates** | **H0.3 Payload sélectif & A/B RRF `k=2` vs `k=60`** | Faible (1–2 j) | **Favorable** (−30 à −70 % bande passante Qdrant) | **Faible** (paramétrage dans `qdrant.js` / `hybrid-search.js`) | Utiliser `with_payload` sélectif sur le chemin d'injection ; corriger l'édition sur `Standard` (rang 4 résiduel : s'assurer que `writeEventText` ré-embedde proprement sur redb sans perdre le lien) ; aligner `k` RRF après test comparatif. |
| **H1 — Quick Wins RP (fort ROI)** | **H1.1 Allocateur strict de budget tokens + Ordre anti-Lost in the Middle** | Moyen (3–5 j) | **Très favorable** (plafond strict 600–3 500 tokens, évite les prompts > 10k) | **Faible** (isolable dans `src/features/vecttauri/memory-budget.js` + hook dans `eventbase-reply.js`) | Arbitrer les 5 blocs (`Core Facts`, `Story State`, `LoreBase`, `EventBase/StoryArc`, `Summarizer`), dégrader automatiquement le format si dépassement, placer `Story State` en fin de bloc mémoire. |
| **H1 — Quick Wins RP (fort ROI)** | **H1.2 Préservation KV Prompt Caching multi-zones** | Moyen (3–5 j) | **Massif** (−50 à −90 % coût/TTFT sur longs chats Anthropic/OpenAI/`llama.cpp`) | **Faible à Moyen** (réglages d'injection + cache d'époque dans `vecttauri/`) | Placer les blocs statiques (`Core Facts`, lore constant) en haut ; injecter le bloc dynamique à `depth = 0/1` ; implémenter l'*Epoch Lock* sur swipes/tours continus ; aligner le batch ghosting sur l'expiration TTL. |
| **H1 — Quick Wins RP (fort ROI)** | **H1.3 Ancrage Verbatim hybride (`key_quotes` + résolution fenêtre brute)** | Faible à Moyen (3–4 j) | **Faible** (+40–100 tokens/événement extrait ; +0 à +250 tokens injectés sur top-2) | **Moyen** (touche `eventbase-schema.js`, `prompts-i18n.js`, `eventbase-injection.js`) | Ajouter `key_quotes` (schema 1.5, rétrocompatible sans ré-extraction obligatoire) et résoudre à la volée les messages `source_window_start..end` pour les top-2 résultats ou les questions de citation. |
| **H2 — Évolutions majeures du moteur RP** | **H2.1 Supersession bi-temporelle & réconciliation d'état** | Élevé (1–2 sem.) | **Modéré** (+1 mini-appel LLM uniquement sur événements mutateurs ; −20 % bruit à terme) | **Moyen à Élevé** (ajouts payload schema 1.5 + filtre `retrieval` + passe de fond) | Ajouter `valid_from_msg`, `valid_to_msg`, `superseded_by`, `supersedes`, `state_domain` ; passe de réconciliation à l'écriture sur types mutateurs + mode *Dreaming* hors-ligne ; synchronisation avec `Story State` & `Entity-Lore`. |
| **H2 — Évolutions majeures du moteur RP** | **H2.2 Filtrage épistémique / Théorie de l'Esprit (`witnesses` / `known_by`)** | Élevé (1–2 sem.) | **Très faible** (0 appel LLM au retrieval, filtrage payload/JS) | **Moyen** (champ extraction + filtre dans `retrieveEvents` & `Entity-Lore`) | Extraire `witnesses` et `epistemic_scope` ; propager `known_by` sur `revelation` ; filtrer ou étiqueter (`Kael DOES NOT KNOW THIS`) selon le casting actif de la scène. |
| **H2 — Évolutions majeures du moteur RP** | **H2.3 Consolidation hiérarchique (Scène → Arc → Saga) & Curation UI** | Élevé (2 sem.) | **Modéré** (1 appel LLM par arc de 50–100 msgs, amorti hors-ligne) | **Faible à Moyen** (`record_level` sur collection + extensions UI `chunk-visualizer`) | Matérialiser les nœuds `arc` et `saga` au-dessus des `story_links` pour `bigger_plot`/`why` ; ajouter Merge, Split, Pin to Core Facts, Mark Superseded, View Source et Undo dans le Database Browser. |
| **H2 — Évolutions majeures du moteur RP** | **H2.4 Déblocage WebView hybride sans Qdrant (palier transition)** | Moyen (1 sem.) | **Faible** (calcul hybride client < 20 ms jusqu'à 10k événements) | **Faible** (implémenté dans `VectorBackend` `builtin-similharity.js` / `standard.js`) | Supporter `listChunks`, filtres payload et `hybridQuery` côté JS/Worker sur les collections `redb`/IndexedDB pour débloquer `StoryArc`, `LoreBase`, `Entity-Lore` et `AgentMode` avant même la refonte Rust. |
| **H3 — Innovations TauriTavern & Recherche** | **H3.1 Backend hybride natif Rust (`qdrant-edge` ou `sqlite-vec`+`FTS5`) + ONNX `ort`** | Très élevé (3–4 sem., côté hôte TauriTavern) | **Optimal** (latence < 5 ms, multi-cœurs, zéro Docker/Qdrant externe) | **Très propre** (nouveau `Backend` derrière l'interface `VectorBackend` existante) | Intégrer `qdrant-edge` (ou `sqlite-vec + FTS5`) + `ort` dans TauriTavern derrière `/api/vector-hybrid/*` ou IPC Tauri ; auto-détection par capacité tout en gardant le support Qdrant Local/Cloud intact. |
| **H3 — Innovations TauriTavern & Recherche** | **H3.2 Harnais d'évaluation RP reproductible in-UI (`RP Recall Lab`)** | Moyen (1–1,5 sem.) | **Nul en génération** (rejeu vectoriel pur < 5 s ; option juge LLM) | **Très faible** (100 % isolé dans `src/features/vecttauri/` + `diagnostics/`) | Rejouer 20–50 sondes sur le chat réel (Rappel@K, Contradictions, Fuites épistémiques, Abstention) avec comparateur A/B Avant/Après sur les traces `Last Retrieval`. |
| **H3 — Innovations TauriTavern & Recherche** | **H3.3 Rétroaction RMM (*Retrospective Utility*) & *Dreaming* sur inactivité** | Moyen (1 sem.) | **Asynchrone** (exécuté en temps mort / idle desktop) | **Très faible** (isolé dans `src/features/vecttauri/`) | Suivre l'utilité réelle des événements récupérés (ReMe `u/f` & RMM citation check) pour rétrograder les distracteurs récurrents et lancer la consolidation/dédoublonnage lors des pauses de session. |

### Synthèse d'exécution recommandée

1. **Stabiliser la base (`H0`)** avant toute nouvelle fonctionnalité : résorber la divergence `core/` vs `src/` sur les modules `vecttauri/` et fermer les derniers balayages à 50 000 points (`Core Facts`, `StoryArc`).
2. **Protéger le portefeuille et la qualité immédiate du joueur (`H1`)** : le trio **Budget tokens + KV-Cache Zone 3 + `key_quotes` verbatim** transforme l'expérience RP dès les 1 000 premiers messages sans alourdir la maintenance des merges `vectfox`.
3. **Résoudre les deux fléaux du RP > 3 000 messages (`H2`)** : la **supersession bi-temporelle** (ne plus injecter un passé périmé comme présent) et le **filtrage épistémique** (respecter ce que chaque PNJ sait vraiment), appuyés par un **Database Browser curatif**.
4. **Concrétiser l'avantage asymétrique TauriTavern (`H2.4` → `H3`)** : lever la dépendance obligatoire à Qdrant externe grâce à un backend hybride embarqué (d'abord en adaptateur WebView, puis nativement en Rust via `qdrant-edge` / `sqlite-vec` + `ort`) et outiller chaque progrès avec le **harnais d'évaluation RP in-UI**.
