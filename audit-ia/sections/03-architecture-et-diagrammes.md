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
| 1 | C4 niveau 1 — contexte | [`c4-niveau1-contexte.mmd`](../diagrams/c4-niveau1-contexte.mmd) | [SVG](../diagrams/c4-niveau1-contexte.svg) · [PNG](../diagrams/c4-niveau1-contexte.png) | VectTauri et ses acteurs / systèmes externes |
| 2 | C4 niveau 2 — conteneurs | [`c4-niveau2-conteneurs.mmd`](../diagrams/c4-niveau2-conteneurs.mmd) | [SVG](../diagrams/c4-niveau2-conteneurs.svg) · [PNG](../diagrams/c4-niveau2-conteneurs.png) | Plan de déploiement logique dans la WebView |
| 3 | C4 niveau 2 — chaîne IA | [`c4-niveau2-chaine-ia.mmd`](../diagrams/c4-niveau2-chaine-ia.mmd) | [SVG](../diagrams/c4-niveau2-chaine-ia.svg) · [PNG](../diagrams/c4-niveau2-chaine-ia.png) | Flux entre EventBase, LoreBase, mémoires dérivées, LLM et stockage |
| 4 | C4 niveau 3 A — extraction | [`c4-niveau3-composants-extraction.mmd`](../diagrams/c4-niveau3-composants-extraction.mmd) | [SVG](../diagrams/c4-niveau3-composants-extraction.svg) · [PNG](../diagrams/c4-niveau3-composants-extraction.png) | Composants d'extraction et d'ingestion |
| 5 | C4 niveau 3 B — récupération / injection | [`c4-niveau3-composants-retrieval.mmd`](../diagrams/c4-niveau3-composants-retrieval.mmd) | [SVG](../diagrams/c4-niveau3-composants-retrieval.svg) · [PNG](../diagrams/c4-niveau3-composants-retrieval.png) | Recherche, Agent Mode, StoryArc, injection |
| 6 | C4 niveau 3 C — LoreBase | [`c4-niveau3-composants-lorebase.mmd`](../diagrams/c4-niveau3-composants-lorebase.mmd) | [SVG](../diagrams/c4-niveau3-composants-lorebase.svg) · [PNG](../diagrams/c4-niveau3-composants-lorebase.png) | Sélection, pick, clés/vecteurs, livraison World Info |
| 7 | C4 niveau 3 D — mémoires dérivées | [`c4-niveau3-composants-derives.mmd`](../diagrams/c4-niveau3-composants-derives.mmd) | [SVG](../diagrams/c4-niveau3-composants-derives.svg) · [PNG](../diagrams/c4-niveau3-composants-derives.png) | Entity-Lore, Living Lore, Story State |
| 8 | Cas d'usage — mémoire conversationnelle | [`cas-utilisation-memoire-conversationnelle.mmd`](../diagrams/cas-utilisation-memoire-conversationnelle.mmd) | [SVG](../diagrams/cas-utilisation-memoire-conversationnelle.svg) · [PNG](../diagrams/cas-utilisation-memoire-conversationnelle.png) | Vectoriser, discuter, rechercher, corriger |
| 9 | Cas d'usage — LoreBase et évaluation | [`cas-utilisation-lorebase-evaluation.mmd`](../diagrams/cas-utilisation-lorebase-evaluation.mmd) | [SVG](../diagrams/cas-utilisation-lorebase-evaluation.svg) · [PNG](../diagrams/cas-utilisation-lorebase-evaluation.png) | Sélection, pick, lore vivant, Entity-Lore, bench |
| 10 | Cas d'usage — exploitation et intégrations | [`cas-utilisation-exploitation-integrations.mmd`](../diagrams/cas-utilisation-exploitation-integrations.mmd) | [SVG](../diagrams/cas-utilisation-exploitation-integrations.svg) · [PNG](../diagrams/cas-utilisation-exploitation-integrations.png) | Configurer, diagnostiquer, API publique, Agent natif |
| 11 | Séquence — réponse, retrieval et injection | [`sequence-reponse-retrieval-injection.mmd`](../diagrams/sequence-reponse-retrieval-injection.mmd) | [SVG](../diagrams/sequence-reponse-retrieval-injection.svg) · [PNG](../diagrams/sequence-reponse-retrieval-injection.png) | Ce qui se passe avant chaque réponse |
| 12 | Séquence — extraction EventBase | [`sequence-extraction-eventbase.mmd`](../diagrams/sequence-extraction-eventbase.mmd) | [SVG](../diagrams/sequence-extraction-eventbase.svg) · [PNG](../diagrams/sequence-extraction-eventbase.png) | Vectorisation manuelle et auto-sync |
| 13 | Séquence — Agent Mode | [`sequence-agent-mode.mmd`](../diagrams/sequence-agent-mode.mmd) | [SVG](../diagrams/sequence-agent-mode.svg) · [PNG](../diagrams/sequence-agent-mode.png) | Planner et requêtes ajoutées |
| 14 | Séquence — pick LoreBase | [`sequence-lorebase-pick.mmd`](../diagrams/sequence-lorebase-pick.mmd) | [SVG](../diagrams/sequence-lorebase-pick.svg) · [PNG](../diagrams/sequence-lorebase-pick.png) | Jev, Haute précision, livraison World Info |
| 15 | Séquence — Living Lore | [`sequence-living-lore.mmd`](../diagrams/sequence-living-lore.mmd) | [SVG](../diagrams/sequence-living-lore.svg) · [PNG](../diagrams/sequence-living-lore.png) | Versions et propositions du lore vivant |
| 16 | Séquence — démarrage | [`sequence-demarrage.mmd`](../diagrams/sequence-demarrage.mmd) | [SVG](../diagrams/sequence-demarrage.svg) · [PNG](../diagrams/sequence-demarrage.png) | Initialisation et enregistrement des intégrations |
| 17 | Merise — MCD 1/2 | [`merise-mcd-memoire-et-recit.mmd`](../diagrams/merise-mcd-memoire-et-recit.mmd) | [SVG](../diagrams/merise-mcd-memoire-et-recit.svg) · [PNG](../diagrams/merise-mcd-memoire-et-recit.png) | Mémoire, récit, profils ; voir section 10 |
| 18 | Merise — MCD 2/2 | [`merise-mcd-lorebase-et-lore-vivant.mmd`](../diagrams/merise-mcd-lorebase-et-lore-vivant.mmd) | [SVG](../diagrams/merise-mcd-lorebase-et-lore-vivant.svg) · [PNG](../diagrams/merise-mcd-lorebase-et-lore-vivant.png) | LoreBase et lore vivant ; voir section 10 |
| 19 | Merise — MLD 1/2 | [`merise-mld-memoire.mmd`](../diagrams/merise-mld-memoire.mmd) | [SVG](../diagrams/merise-mld-memoire.svg) · [PNG](../diagrams/merise-mld-memoire.png) | Tables mémoire et récit ; voir section 10 |
| 20 | Merise — MLD 2/2 | [`merise-mld-lorebase.mmd`](../diagrams/merise-mld-lorebase.mmd) | [SVG](../diagrams/merise-mld-lorebase.svg) · [PNG](../diagrams/merise-mld-lorebase.png) | Tables LoreBase et lore vivant ; voir section 10 |
| 21 | Merise — vues dérivées | [`merise-vues-derivees.mmd`](../diagrams/merise-vues-derivees.mmd) | [SVG](../diagrams/merise-vues-derivees.svg) · [PNG](../diagrams/merise-vues-derivees.png) | Concepts reconstruits, non persistés |

Sources C4 natives conservées, non publiées comme images : [`c4-niveau1-contexte.native.mmd`](../diagrams/native-c4/c4-niveau1-contexte.native.mmd), [`c4-niveau2-conteneurs.native.mmd`](../diagrams/native-c4/c4-niveau2-conteneurs.native.mmd), [`c4-niveau3-composants-eventbase-ia.native.mmd`](../diagrams/native-c4/c4-niveau3-composants-eventbase-ia.native.mmd), [`c4-niveau3-composants-lorebase-derives.native.mmd`](../diagrams/native-c4/c4-niveau3-composants-lorebase-derives.native.mmd). Elles sont valides pour Mermaid 11.12.2 mais leur rendu automatique est illisible sur ce volume de relations ; les flowcharts publiés portent la même information.

---

## 3.1 C4 niveau 1 — contexte

![C4 niveau 1 — VectTauri et son contexte](../diagrams/c4-niveau1-contexte.svg)

*Source : [`c4-niveau1-contexte.mmd`](../diagrams/c4-niveau1-contexte.mmd) — rendu : [PNG](../diagrams/c4-niveau1-contexte.png).*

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

![C4 niveau 2 — plan de déploiement logique](../diagrams/c4-niveau2-conteneurs.svg)

*Source : [`c4-niveau2-conteneurs.mmd`](../diagrams/c4-niveau2-conteneurs.mmd) — rendu : [PNG](../diagrams/c4-niveau2-conteneurs.png).*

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

![C4 niveau 2 — chaîne de traitement IA](../diagrams/c4-niveau2-chaine-ia.svg)

*Source : [`c4-niveau2-chaine-ia.mmd`](../diagrams/c4-niveau2-chaine-ia.mmd) — rendu : [PNG](../diagrams/c4-niveau2-chaine-ia.png).*

Cette vue complète le plan de déploiement en montrant les flux entre les conteneurs. Elle se lit avec les séquences de la section 3.5 :

- **Extraction et écriture.** L'hôte déclenche l'auto-sync ou l'utilisateur lance Vectorize Content. EventBase découpe le chat en fenêtres, appelle le LLM et écrit les événements via le socle vectoriel (`src/features/eventbase/content-vectorizer.js:108`, `:969` ; `src/features/eventbase/eventbase-chat-sync.js:469` ; `src/features/eventbase/eventbase-workflow.js:320`).
- **Réponse.** L'intercepteur prépare la mémoire avant la réponse. Le pick LoreBase est lancé **en parallèle** de l'étape EventBase, puis les picks sont tenus pour le scan World Info suivant (`src/index.js:585-614` ; `src/features/lorebase/lorebase-reply.js:748-768`).
- **Mémoires dérivées.** Entity-Lore, Living Lore et Story State lisent les événements stockés et écrivent respectivement dans les lorebooks (via l'hôte), dans `chatMetadata` et dans les settings (`src/index.js:107-129` ; `src/features/entity-lore/entity-lore.js:202-216` ; `src/features/living-lore/living-lore.js:219-232` ; `src/features/vecttauri/story-state.js:18-25`).
- **Socle partagé.** EventBase, LoreBase et les mémoires dérivées convergent vers le socle vectoriel (embeddings et banques) et vers les adaptateurs LLM (`src/features/eventbase/eventbase-retrieval.js:867` ; `src/features/lorebase/lorebase-reply.js:445-492` ; `src/features/llm-provider/llm-provider-call.js:385`).

---

## 3.3 C4 niveau 3 — composants des parties IA

Le niveau 3 est volontairement réparti en quatre vues pour rester lisible. Chaque vue reprend des composants logiques ; un même module peut apparaître dans deux vues. Les sources C4 natives équivalentes sont dans `diagrams/native-c4/` et ne sont pas publiées comme images du fait de leur mise en page.

### 3.3.1 Vue A — orchestration, extraction et stockage

![C4 niveau 3 A — extraction EventBase](../diagrams/c4-niveau3-composants-extraction.svg)

*Source : [`c4-niveau3-composants-extraction.mmd`](../diagrams/c4-niveau3-composants-extraction.mmd) — rendu : [PNG](../diagrams/c4-niveau3-composants-extraction.png).*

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

![C4 niveau 3 B — récupération et injection](../diagrams/c4-niveau3-composants-retrieval.svg)

*Source : [`c4-niveau3-composants-retrieval.mmd`](../diagrams/c4-niveau3-composants-retrieval.mmd) — rendu : [PNG](../diagrams/c4-niveau3-composants-retrieval.png).*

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

![C4 niveau 3 C — LoreBase](../diagrams/c4-niveau3-composants-lorebase.svg)

*Source : [`c4-niveau3-composants-lorebase.mmd`](../diagrams/c4-niveau3-composants-lorebase.mmd) — rendu : [PNG](../diagrams/c4-niveau3-composants-lorebase.png).*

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

![C4 niveau 3 D — mémoires dérivées](../diagrams/c4-niveau3-composants-derives.svg)

*Source : [`c4-niveau3-composants-derives.mmd`](../diagrams/c4-niveau3-composants-derives.mmd) — rendu : [PNG](../diagrams/c4-niveau3-composants-derives.png).*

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

![Cas d'usage — mémoire événementielle](../diagrams/cas-utilisation-memoire-conversationnelle.svg)

*Source : [`cas-utilisation-memoire-conversationnelle.mmd`](../diagrams/cas-utilisation-memoire-conversationnelle.mmd) — rendu : [PNG](../diagrams/cas-utilisation-memoire-conversationnelle.png).*

Cette vue couvre le cycle quotidien : vectoriser, synchroniser, discuter, rechercher un souvenir, corriger ou épingler, consulter. Le cas « Discuter avec mémoire » inclut « Récupérer et injecter la mémoire » ; l'exécution de l'intercepteur et l'injection sont décrites dans la séquence 3.5.1. « Vectoriser » et « Synchroniser automatiquement » incluent l'extraction et le stockage : la vectorisation manuelle passe par `content-vectorizer.js:108` et `:969`, l'auto-sync par les événements de chat (`src/index.js:992-999`) et `runAutoSync` (`src/features/eventbase/eventbase-chat-sync.js:469`). La correction d'événements dispose des routes d'édition et de suppression d'EventBase (`src/features/eventbase/eventbase-event-edits.js:1-29`), et la consultation s'appuie sur le Database Browser, l'inspecteur de récupération et « Where were we » (`src/features/recap/index.js:1-4`, `src/features/vecttauri/retrieval-inspector.js:1-15`).

### 3.4.2 LoreBase, lore vivant et évaluation

![Cas d'usage — LoreBase, lore vivant et évaluation](../diagrams/cas-utilisation-lorebase-evaluation.svg)

*Source : [`cas-utilisation-lorebase-evaluation.mmd`](../diagrams/cas-utilisation-lorebase-evaluation.mmd) — rendu : [PNG](../diagrams/cas-utilisation-lorebase-evaluation.png).*

Cette vue couvre les cas où le lorebook est la cible : sélectionner des entrées, générer clés et vecteurs, obtenir le lore adapté à la réponse (avec le pick Jev/Luna), relire les mises à jour du lore vivant, générer ou mettre à jour les entrées Entity-Lore, évaluer la qualité du lore. Le cas « Obtenir le lore adapté » inclut le pick (`src/features/lorebase/lorebase-reply.js:445-492`, `:628-668`), et la livraison passe par le World Info (`src/features/lorebase/lorebase-delivery.js:202-308`). Le cas « Évaluer la qualité du lore » est couvert par le testeur LoreBase et le bench (`src/features/lorebase/lorebase-tester.js:1-10`, `src/features/lorebase/lorebase-bench-runner.js:1-30`).

### 3.4.3 Exploitation et intégrations

![Cas d'usage — exploitation et intégrations](../diagrams/cas-utilisation-exploitation-integrations.svg)

*Source : [`cas-utilisation-exploitation-integrations.mmd`](../diagrams/cas-utilisation-exploitation-integrations.mmd) — rendu : [PNG](../diagrams/cas-utilisation-exploitation-integrations.png).*

Cette vue rassemble la configuration, la gestion des collections, le diagnostic, l'export/import, l'évaluation de la mémoire, l'API publique et les outils de l'Agent natif. Les routes d'évaluation de la mémoire sont le Recall Lab (`src/features/recall-lab/index.js:1-5`) et le Query Tester / les diagnostics (`src/features/diagnostics/index.js:1-4`). L'export/import d'une collection est couvert par `collection-export.js` (`src/features/collections/collection-export.js:562-608`) et le PNG (`src/features/collections/png-export.js:1-34`). L'API publique et les outils Agent sont décrits dans `public-api.js:1-12` et `agent-tools.js:1-15`.

---

## 3.5 Diagrammes de séquence

Les séquences sont des reconstructions du chemin nominal, avec les branches importantes. Les branches d'erreur exhaustives (multi-comptes, collections archivées seules, modes expérimentaux, tests) ne sont pas toutes dessinées ; les citations permettent de remonter au code.

### 3.5.1 Réponse : préparation avant génération

![Séquence — réponse, récupération et injection](../diagrams/sequence-reponse-retrieval-injection.svg)

*Source : [`sequence-reponse-retrieval-injection.mmd`](../diagrams/sequence-reponse-retrieval-injection.mmd) — rendu : [PNG](../diagrams/sequence-reponse-retrieval-injection.png).*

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

![Séquence — extraction EventBase](../diagrams/sequence-extraction-eventbase.svg)

*Source : [`sequence-extraction-eventbase.mmd`](../diagrams/sequence-extraction-eventbase.mmd) — rendu : [PNG](../diagrams/sequence-extraction-eventbase.png).*

- **Deux déclencheurs.** La vectorisation manuelle (`Vectorize Content`, `Sync chat` ou commandes) passe par le module de vectorisation (`src/features/eventbase/content-vectorizer.js:108`, `:682`, `:969`). L'auto-sync est déclenché par les événements de chat, débouncés (`src/index.js:570`, `:992-999`), puis vérifie l'interrupteur maître, le chat, la collection en usage, l'auto-sync de la collection et la disponibilité du backend (`src/features/eventbase/eventbase-chat-sync.js:320-468`).
- **Fenêtres.** L'ingestion lit le pointeur de la collection (`extractedWindows`, `vectorizationTip`, `unfinishedWindows`, etc.) et les fenêtres évitées (`src/features/eventbase/eventbase-store.js:45-75`), puis calcule les fenêtres et le commit boundary (`src/features/eventbase/eventbase-workflow.js:320-600`).
- **Extraction.** Pour chaque lot, `extractEvents` appelle l'extracteur (`src/features/eventbase/eventbase-extractor.js:454`, `:602`). Le LLM produit des événements ; le parseur et `validateEvent` appliquent le vocabulaire `EVENT_TYPES`, les bornes d'importance, le schéma 1.7 (`src/features/eventbase/eventbase-schema.js:27-46`, `:60`, `:274-373`). L'extracteur ajoute `event_id` et les champs de provenance (`src/features/eventbase/eventbase-extractor.js:774-783`).
- **Durabilité.** L'insertion passe par `insertEvents` (`src/features/eventbase/eventbase-store.js:489-600`) ; le marquage des fenêtres et le pointeur n'ont lieu qu'après la réussite de l'insertion (`src/features/eventbase/eventbase-workflow.js:1082-1101`). Les fenêtres en échec restent sur `unfinishedWindows`.
- **Suites.** En fin de run, les écouteurs sont notifiés (`src/index.js:107-129`) : API publique, Entity-Lore, Living Lore, suggestions de fusion. Story State est lancé par `onExtractionRun` si l'auto-sync est actif (`src/features/eventbase/eventbase-workflow.js:674-678`). Les liens StoryArc des nouveaux événements sont lancés en arrière-plan si le mode StoryArc est actif (`src/features/eventbase/eventbase-workflow.js:1507-1518`).

### 3.5.3 Agent Mode

![Séquence — Agent Mode](../diagrams/sequence-agent-mode.svg)

*Source : [`sequence-agent-mode.mmd`](../diagrams/sequence-agent-mode.mmd) — rendu : [PNG](../diagrams/sequence-agent-mode.png).*

- **Sélection du mode.** `retrieveEventsForTurn` donne la priorité à StoryArc, puis à Agent Mode si `agentic_retrieval_enabled` est vrai et que le backend est Qdrant ; sinon, recherche simple (`src/features/eventbase/agentic-retrieval.js:97-112`). Un backend non-Qdrant déclenche un avertissement de configuration et un repli.
- **Parallélisme.** `_retrieveWithPlanner` exécute en parallèle le pré-search (`retrieveEvents`) et `_searchPlannedQueries` (`src/features/eventbase/agentic-retrieval.js:219-223`). Le planner reçoit le chat récent et les paramètres de connexion, avec les limites de temps et de requêtes (`:306-438`). Un échec du planner ou une liste de requêtes vide n'annule pas le pré-search : le tour utilise le pré-search et signale une recherche en échec (`:225-233`, `:279-296`).
- **Requêtes ajoutées.** Chaque requête validée est embeddée puis recherchée dans les collections vivantes (`:456-526`). Les hits sont ajoutés aux sièges du pré-search par `seatPlannerHits`, sous conditions d'importance, de déduplication, de visibilité dans le contexte et de Core Facts (`:236-250`) ; les sièges du pré-search sont conservés.
- **Traçabilité.** Le debug du tour porte `agenticMode`, les requêtes, la rationale et les temps des appels (`:257-268`). Ces informations sont visibles par l'inspecteur de récupération ; elles ne sont pas persistées.

### 3.5.4 Pick LoreBase

![Séquence — pick LoreBase](../diagrams/sequence-lorebase-pick.svg)

*Source : [`sequence-lorebase-pick.mmd`](../diagrams/sequence-lorebase-pick.mmd) — rendu : [PNG](../diagrams/sequence-lorebase-pick.png).*

- **Livres prenants.** Le pick ne lit que les livres du chat et la sélection en usage (verrouillée au chat, sinon au personnage) ; une entrée ne participe que si elle est sélectionnée et **prête** : clés stockées et vecteurs du modèle courant présents (`src/features/lorebase/lorebase-reply.js:208-253` ; `src/features/lorebase/lorebase-readiness.js:1-20`). Une entrée non prête produit un message et n'est pas envoyée.
- **Trois stratégies.** Fast and Cheap [Jev] et Accurate and Fast [Jev] reposent sur Jev, respectivement sur l'entrée entière et sur ses parties ; High Accuracy utilise le modèle LoreBase et peut faire un second regard (`src/features/lorebase/lorebase-reply-core.js:28-57` ; `src/features/lorebase/lorebase-reply.js:445-492`). Jev est appelé via la route Similharity `/api/plugins/similharity/lorebase/decisions`, pas via `postChatCompletion` (`src/features/lorebase/lorebase-jev.js:66-107` ; `src/features/lorebase/lorebase-routes.js:14-40`).
- **Pool de recherche.** Au-delà de 100 entrées, les deux textes de scène (dernier message et message précédent, coupés au plus récent) sont embeddés et recherchés en une requête par texte, sur l'ensemble des livres prenants ; le pool garde les 100 meilleures entrées (`src/features/lorebase/lorebase-jev-core.js:20-22`, `:189-233` ; `src/features/lorebase/lorebase-vectors.js:280-307`).
- **Budget et sortie.** Le budget Lore est consommé par le pick ; les pins du chat partent avant, puis le carry over des réponses précédentes ; l'envoi est enregistré dans `chatMetadata` (`src/features/lorebase/lorebase-reply.js:389-443`). Un pick réutilisable peut être repris sur swipe ou régénération (`:389-443`).
- **Livraison.** Après la tenue des picks, le scan World Info vide les clés des entrées décidées, ajoute les picks comme entrées sans clés et laisse SillyTavern scanner ; le budget World Info paie ses propres entrées d'abord, puis les picks, le plus nécessaire d'abord (`src/features/lorebase/lorebase-delivery.js:104-111`, `:202-320` ; `src/features/lorebase/lorebase-delivery-core.js:1-21`). Aucun lorebook n'est modifié par ce mécanisme ; les picks sont livrés dans le prompt (`lorebase-delivery-core.js:21`, `LOREBOOK_TAG = 'VectLorebook'`).

### 3.5.5 Living Lore

![Séquence — Living Lore](../diagrams/sequence-living-lore.svg)

*Source : [`sequence-living-lore.mmd`](../diagrams/sequence-living-lore.mmd) — rendu : [PNG](../diagrams/sequence-living-lore.png).*

- **Déclencheurs.** Un run EventBase qui ajoute des événements notifie les écouteurs (`src/index.js:107-129`) ; Living Lore vérifie les entrées que les nouveaux événements nomment (`src/features/living-lore/living-lore.js:219-232`). La suppression ou la correction d'événements déclenche `checkLivingEvidenceSoon` (`src/index.js:118-125` ; `src/features/living-lore/living-lore.js:205-217`). « Check now » lance un run complet après confirmation, sur toutes les entrées dues (`src/features/living-lore/living-lore.js:234-252`).
- **Lecture des sources.** Living Lore lit les événements stockés (`readChatStoryEvents`), les livres du chat (sauf le livre propre d'Entity-Lore) et le record du chat (`chatMetadata.vecttauri_living_lore`) (`src/features/living-lore/living-lore.js:159-191` ; `src/shared/living-lore.js:21` ; `src/shared/living-lore-core.js:35`).
- **Édition.** Jev, s'il est configuré, dit d'abord si les événements appellent une édition ; le modèle LoreBase propose ensuite des éditions `find` / `replace` ; Jev peut vérifier les changements ; le maximum de longueur et les textes autorisés sont contrôlés (`src/features/living-lore/living-lore.js:378-474` ; `src/features/living-lore/living-lore-prompts.js:1-79`). Au plus cinq entrées par run automatique, trois appels à la fois (`src/features/living-lore/living-lore.js:29-31`, `:287-322` ; `:254-286`).
- **Stockage et livraison.** Les versions ont un texte, une ancre (`anchor`), une position de lecture, des changements et des preuves ; elles sont conservées dans le record du chat, pas dans le lorebook (`src/shared/living-lore-core.js:20-35`, `:49-75` ; `src/features/living-lore/living-lore.js:476-482`). La sixième version au-delà est abandonnée (`src/features/living-lore/living-lore-core.js:25`, `:379`). Le scan World Info remplace le contenu de l'entrée par la version courante si son ancre et ses preuves sont valides (`src/shared/living-lore.js:30-56` ; `src/features/living-lore/living-lore-scan.js:21-42`).
- **Décisions utilisateur.** Accepter, rejeter, annuler ou verrouiller modifie le record du chat (`src/features/living-lore/living-lore.js:544-552`). Avec « Ask before each update », la version reste une proposition (`:451`) ; les versions dont une preuve a été supprimée ou corrigée ne sont plus envoyées (`:193-203`).

### 3.5.6 Démarrage

![Séquence — démarrage](../diagrams/sequence-demarrage.svg)

*Source : [`sequence-demarrage.mmd`](../diagrams/sequence-demarrage.mmd) — rendu : [PNG](../diagrams/sequence-demarrage.png).*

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
- **Résultat.** Les **21 diagrammes publiés** sont parsés et rendus sans erreur. Les 4 sources C4 natives ont aussi été parsées. La méthode, le résultat et les conventions de reproduction sont consignés dans [`audit-ia/diagrams/README.md`](../diagrams/README.md).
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
