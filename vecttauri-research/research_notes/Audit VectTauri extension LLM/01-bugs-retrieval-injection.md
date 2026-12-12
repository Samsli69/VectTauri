# Audit Domaine 1 — Bugs retrieval/injection VectTauri

> Transcription par le coordinateur du résumé intégral de l'agent explore n°1 (lecture seule, fichier créé par le parent). Méthode d'attribution : `git blame` (KritBlade/LeviTheWeasel = amont VectFox ; `sam` = développement local du fork) + commentaires d'en-tête. HEAD vérifié : `59a0030d Merge branch 'port/vectfox-dev-4.1.27'`.

## Top findings

**1. [P2][Confirmé][Adaptation TauriTavern sur design Héritage VectFox] Rerank natif Qdrant : le « cosinus » est un score RRF.**
`src/features/vector-backend/builtin-qdrant.js:1098-1112` — la formule multiplie `weights.cosine × rrfScoreScale × $score`, où `$score` est le score de fusion RRF de la prefetch interne (L.1100-1102), pas une similarité cosinus. `rrfScoreScale` jamais envoyé par le client (`rerankParams` sans échelle : `src/features/eventbase/eventbase-retrieval.js:691-698` ; défaut 1 en L.1083 du builtin). Conséquence : avec RRF k=2 Qdrant, la jambe « similarité » vaut ~0,03–0,66 × 0,55 au lieu de cosinus 0–1 × 0,55 (chemin JS L.862-872) ; importance/persist/recency pèsent relativement beaucoup plus que configuré. Le mode compare (L.207-236) montre la divergence, mais le défaut de fabrication demeure. Rerank natif actif par défaut (`eventbase_native_rerank: true`, `src/index.js:410`). Blame : builtin sam `e449a2b0` (« support Qdrant through the builtin REST transport »). Recoupe agent 10 (§6).

**2. [P2][Confirmé][Héritage VectFox] BM25 client-side : la TF est détruite par le tokenizer.**
`src/features/keyword-search/bm25-scorer.js:339-386` : `tokenize()` dédoublonne par défaut (`dedupe=true`). Or `indexDocuments` (L.505-528) tokenise titre/tags/contenu sans `dedupe:false` : tout terme de contenu a tf≡1 (seuls doublons artificiels ×4 du field-boosting créent tf > 1). La « saturation TF » BM25+ (L.580-589) et normalisation de longueur opèrent sur comptes de termes uniques. Contraste : encodeur sparse A3 fait correctement `dedupe:false` (`sparse-vector-encoder.js:57-68`). Impacte A1 (défaut EventBase Standard, `eventbase-search.js:29` → `'bm25'`) et A2. Blame LeviTheWeasel 2025-12. Recoupe agent 10 (§3).

**3. [P2][Confirmé][Mixte : Héritage KritBlade + pièces adaptation sam] Échecs archives avalés et mis en cache de réutilisation.**
`eventbase-retrieval.js:389-418` : chaque échec d'embedding/recherche d'archive logué (`log.error`) puis `continueRun` avec fallback vide — aucun compteur remonté. Le workflow ne connaît donc pas l'échec (`eventbase-workflow.js:1385`, puis `hasFailedSearch` L.1439-1442 ne lit que `debug` de la recherche live) : pas de toast « mémoire incomplète », et la recherche incomplète est conservée par `keepSearch` pour un swipe dans les 5 min. Asymétrie avec les collections live d'autres chats, comptées (retrieval.js:758-762).

**4. [P2][Confirmé][Héritage VectFox] Corpus-IDF : troncature silencieuse à 10 000 chunks + scan non annulable dans la requête.**
`src/features/vector-backend/corpus-stats.js:58` (`FETCH_LIMIT = 10000`), L.193-205 (réponse parsée sans lire `hasMore`/`total`), L.264-267 (`N = items.length` tronqué, y compris chunks vides). Au-delà de 10 000 points, N/df/avgLen calculés sur échantillon en ordre d'id arbitraire, sans avertissement. De plus `getCorpusStats(collectionId, settings)` (L.110) ne prend aucun `signal` : fetch (L.184) et tokenisation non annulables par timed-run — premier tour d'une session paie le scan complet (repli local seulement après coup via catch appelants, `vector-api.js:934-946`, `hybrid-search.js:203-217`). Blame KritBlade `203febeb`. Recoupe agent 10 (§3 IDF corpus).

**5. [P2][Confirmé][Héritage VectFox] Standard sans plugin : coercition du poids cosinus calculée puis ignorée.**
Le code calcule `effectiveCosine = 0` et `rerankWeights` redistribué (retrieval.js:671-684, commentaire d'intention L.662-670), mais le scoring JS réel reconstruit `rawWeights` sans cette coercition (L.825-831) et l'utilise en L.867-872. Avec scores backend à 0, le boost ancre (+0,20 par défaut, L.105-109, non renormalisé) pèse ~2,2× trop lourd relativement aux autres signaux, et `debug.weights` rapporte de mauvais poids. Blame KritBlade `50a476ad`. Recoupe agent 10 (§6).

**6. [P2][Confirmé][Héritage VectFox] Récence : bonus maximal pour tout événement « futur » ou cross-chat, quasi nul pour événements sans date.**
`eventbase-retrieval.js:74-83` : `age = chatLength - source_window_end`, clampé ≥ 0. Événement d'archive/d'autre chat avec `source_window_end > chatLength` obtient recency = 1,0 systématiquement (archives scorées en JS sans distinction de frame, L.860-872 ; `_sortFrame` posé L.414-416 non consulté). À l'inverse, `source_window_end` absent → défaut 0 → bonus ≈ 0,03 sur longue conversation, quelle que soit pertinence. Chemin natif Qdrant diverge encore (`exp_decay` symétrique, builtin-qdrant.js:1110).

**7. [P2][Confirmé — absence][Héritage VectFox] Aucun budget global de caractères/tokens à l'injection.**
`src/shared/eventbase-injection-core.js:7-8` l'assume (« No hard character budget ») : ni bloc EventBase (top-K UI ≤ 32, formats densetext/json détaillés sans borne par champ), ni Core Facts (≤ 30 events épinglés, `formatCoreFactsBlock` L.468-480 sans troncature), ni StoryArc (borne en lignes, pas caractères, `story-arc-core.js:152-158`) n'ont de plafond. Seul Summarizer a `max_chars` (défaut 10 000, `summarizer-injection.js:540`), dont premier bloc peut le dépasser (L.587) et balises non comptées. Scénario : top-K 32 + 30 Core Facts + récap 10k + bloc StoryArc sur contexte déjà long → dépassement silencieux côté hôte.

**8. [P3][Confirmé][Héritage VectFox] A2 « hybride » client : rappel borné à l'ANN et fusion RRF réordonnée par constantes codées en dur.**
`src/features/vector-backend/hybrid-search.js:150` (`expandedTopK = min(topK*3, 100)`) et L.193-225 : BM25 ne score que candidats ANN — événement purement lexical hors ANN-100 invisible (limite documentée L.193-197, mais réelle). Puis `reciprocalRankFusion` (L.348-387) ré-trie par score synthétique maison (0,55 vecteur / 0,45 texte, saturation BM25 K=3, bonus double-signal 8 %, pénalités 0,55/0,6) au lieu de l'ordre RRF ; `hybrid_vector_weight`/`hybrid_text_weight` réglages ignorés en branche RRF (appel L.231-234). Blame LeviTheWeasel 2025-12.

**9. [P3][Confirmé, impact partiel][Héritage VectFox] Scores incomparables entre voies dans les déduplications.**
`dedupeEventsByIdentity` (retrieval.js:295-304) garde le plus grand `.score` alors que les échelles diffèrent selon voie (cosinus, score combiné A1 `vector-api.js:901-906`, score synthétique A2, formule native), y compris lors de la fusion archives (L.800). `_candidateSimScore` (L.427-429) préfère `.score` à `vectorScore` pour seuil d'échappement 0,75 (L.471-477) : en A1/A2, score combiné/synthétique comparé à 0,75, pas une similarité. Normalisation BM25 par lot (`bm25-scorer.js:716-721`, max du batch) rend scores d'un même événement dépendants de ses voisins de requête.

**10. [P3][Confirmé sur le builtin][Adaptation TauriTavern] Rerank natif : événements à champs manquants disparaissent.**
`builtin-qdrant.js:1091-1096` : filtre `importance >= min` et `source_window_end < seuil` en Qdrant — point sans ces champs exclu, alors que chemin JS les conserve (retrieval.js:818 « missing importance → pass » ; L.504-505 `windowEnd ?? -1`). Événements hérités sans `importance`/`source_window_end` injectés en A1/A2 mais pas en A3 natif.

**11. [P3][Suspect][Héritage VectFox] Seuil de similarité du rerank lu sur une recherche dense seule.**
retrieval.js:186-205 + `keepRerankedEventsAtThreshold` (`eventbase-search.js:122-131`) : événement entré par jambe sparse mais hors des 64 premiers dense reçoit `vectorScore = 0` et est éliminé dès que `threshold > 0`, alors que commentaire (L.183-185) présente fenêtre comme « aussi large que la jambe similarité » du rerank (dense et sparse). Défaut 0 par défaut (`index.js:347`) → impact seulement si utilisateur monte le seuil.

**12. [P3][Suspect][Attribution incertaine] Budget temps StoryArc sous-estimé quand merges d'entités sérialisent listing→pool.**
`src/shared/retrieval-budget.js:183-188` alloue `3×planner + 1×query` au-delà de la base. Or avec merges, pools attendent listing (`story-arc-retrieval.js:334-338`) : chemin réel ≈ routeur ∥ pré-recherche, puis listing (1×query) + pool (1×query) séquentiels, puis pick + cut (2×planner). Si `queryTimeout > base + planner` (réglages extrêmes : planner 1 s, query 60 s), borne totale inférieure au temps légitime somme des étapes — le tour perd la mémoire alors que chaque étape est dans son propre délai.

**13. [P3][Suspect][Ajout VectTauri probable, sam `b16b0f48`] Trou résiduel de la clé de réutilisation swipe.**
`src/shared/eventbase-search-reuse.js:31-36` exclut tout réglage objet/array de la clé (dont motifs Text Cleaning). Textes dérivés (`searchText`, `keywordQuery`) dans la clé couvrent l'essentiel ; mais tours lus par planner/routeur nettoyés séparément (`agentic-retrieval.js:950`) alors que empreinte chat L.44-59 porte sur texte brut : changement de motif n'affectant que messages anciens (dans profondeur planner, hors fenêtre `settings.query`) peut réutiliser requêtes planifiées périmées. Risque faible, borné TTL 5 min.

**14. [P3][Suspect][Mixte sam/KritBlade] Summarizer : page partielle acceptée si plugin externe tronque.**
`summarizer-injection.js:448-457` retourne dès que page contient ≥ N événements, sans exiger `!hasMore` (vérifié seulement à `windowStart === 0`). Écarté pour builtin Tauri : `listItemsPage` marche toutes pages quand `wanted = Infinity` (`builtin-qdrant.js:813-846`). Ne concerne qu'un transport plugin honorant `scrollLimit: 500` (L.413) comme une seule page.

**15. [P3][Suspect][Attribution incertaine] Ghosting : profondeur WI en cache potentiellement périmée.**
`src/features/eventbase/summarizer-injection.js:83-97` : si refresh échoue, ancien `_maxEntryScanDepth` conservé silencieusement ; entrée WI nouvellement approfondie pourrait voir ses messages fantasmés hors prompt avant scan WI. Sens d'erreur reste conservateur pour autres cas (plancher `keepRecent ≥ 1`, WI, voir L.315-324).

**16. [P3][Confirmé mineur][Attribution incertaine] Ordre multi-conversations : en-tête promis faux.**
`src/shared/eventbase-injection-core.js:237-242` annonce tri global par `message_order`, mais `_orderEventsForPresentation` (L.326-346) groupe par conversation (ancres `real_world_date`, égalité = ordre de pertinence) ; événements sans `source_window_end` partent en fin de frame (L.315-317). Trompeur pour modèle en présence archives/cross-chat.

**17. [P3][Confirmé perf][Héritage VectFox] Complexités quadratiques au fil du tour.**
Dédoublonnage par paires avec reconstruction de `Set` à chaque comparaison (`retrieval.js:56-65`, boucle L.881-889) : O(candidats² × caractères). `pickVariedEvents` rescans en O(seats × candidats) (`event-variety-core.js:40-51`). Présence : regexp recompilée par nom et par texte (`story-arc-entity-core.js:128-129`, appelé depuis `eventbase-presence-core.js:48`). Listing StoryArc complet (plafond 50 000, `story-arc-retrieval.js:41,147-153` — même troncature silencieuse potentielle, `isWholeListing` ne regarde pas `hasMore`). Acceptables aux volumes par défaut, sensibles avec beaucoup collections/pièces (chaque couple collection×texte×pièce lance recherche topK×2).

## Faux positifs écartés (vérifiés)

- **Plafond `eventbase_max_search_pieces` (défaut 4)** : pas silencieux — `log.lifecycle` annonce nombre de pièces écartées (`retrieval.js:354-362`) ; cap 1 = première pièce documenté et testé.
- **Réutilisation après purge/import** : couverte — `clearStateOfDeletedOrImportedCollection` → `invalidateStoryEventsCache` → `forgetReusableSearch` (`story-arc-events-cache.js:70-72`, `eventbase-store.js:1187-1189`).
- **Off-by-one fenêtre de dédup** : distance < gap supprimée, ≥ gap conservée — conforme doc (retrieval.js:469) ; `gap=0` désactive bien pour événements datés.
- **Seuil de troncature corpus sur chemin import** : `insertChunksWithVectors` invalide explicitement cache corpus (`collection-export.js:454-464`).
- **Erreurs avalées du rerank natif** : fallback logué en `warn` une seule fois au plus haut niveau (`hybrid-search.js:103-113`, retrieval.js:241-244) et aucun fallback après `signal.aborted`.

## Ce qui est sain

- **Timed runs** (`src/shared/timed-run.js`) : propagation stricte AbortSignal, politiques d'échec explicites par étape, aucun départ de requête après fin du run, publication gardée par `run.isCurrent()` avant chaque `setExtensionPrompt` (reply.js, summarizer-injection.js:58-62, workflow.js:1432-1438).
- **Réutilisation swipe** (hors finding n°3) : clé complète (chat, textes, collections+rôles, réglages scalaires), TTL 5 min, époque anti-course (`eventbase-search-reuse.js:82-114`), oublis systématiques sur écritures/pins/merges/retraits.
- **Intercepteur** (`src/index.js:501-503` → `eventbase-reply.js:153-249`) : vidage des blocs à chaque génération avant tout retour anticipé (pas de fuite mémoire d'un tour à l'autre, prompts quiet inclus), borne de temps par chemin via `retrieval-budget.js` (bug historique #16 planner 30 s > budget 15 s corrigé et testé).
- **Déduplication en couches** : identité d'abord (évite échappement par score, finding n°9 nonwithstanding), puis similarité, puis profondeur de contexte, puis Core Facts — appliquée aussi aux sièges planner et StoryArc.
- **Ghosting conservateur** : planchers WI + ≥1 message gardé, summaries/non-lus/copies étrangères jamais retirés, snap-down par batch préservant préfixe pour cache provider (`summarizer-injection.js:284-362`).
- **Présentation** : rangs de pertinence estampillés avant tri chronologique, marques `changed_since`/`not_present` alignées par index avant réordonnancement, temps relatifs désactivés en multi-frame (`eventbase-injection-core.js:27-34,417-443`).
- **Sparse A3** : vraie TF (`dedupe:false`), hash FNV-1a documenté, verrou mode tokenizer à l'ingestion.
- **Couverture de tests** substantielle sur budget (`tests/retrieval-budget.test.js`), réutilisation, dédup et fenêtre récente summarizer — réserve : mock test summarizer ignore `scrollLimit` (`tests/summarizer-recent-window.test.js:87-106`), ce qui masque finding n°14 sur transport plugin.
