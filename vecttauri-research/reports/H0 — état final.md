# H0 — état final (06/12/2026)

Suite de « Documentation complète, audit et roadmap RP — VectTauri.md », §4.1 et §5.4 (horizon H0).
Rien n'est commité : tout est dans l'arbre de travail de `main`.

## Vérification

`npm test` → exit 0 : 288 fichiers / 4 464 tests passés, 1 fichier / 6 tests ignorés.
`check:host-imports` et `check:profile-request-signal` sont toujours en SKIP (pas de checkout TauriTavern voisin).
**Rien n'a été essayé dans TauriTavern** : ni Qdrant Cloud réel, ni le repli HTTP natif de Tauri, ni l'éditeur Story State à l'écran.

## Fiche par fiche

| Fiche | État | Qui |
|---|---|---|
| P0-1 Last Retrieval (clé UUID, recency / anchor / formula) | fait | agent précédent |
| P0-2 Core Facts sur `src/`, borné par `runBoundedRetrieval` + `AbortSignal` | fait | agent précédent |
| P0-2 suppression des 48 fichiers `core/`, `backends/`, `providers/`, `utils/` | **fait** | cette reprise |
| P0-2 règle `no-legacy-root-tree` dans `.dependency-cruiser.cjs` | **fait** | cette reprise |
| P0-3 Story State vidé du prompt, toast de coupe pour Core Facts / Story State, `onFullIngestionRun` | fait | agent précédent |
| P0-3 défauts Story State déclarés dans `defaultSettings` | **fait** | cette reprise |
| P0-3 éditeur de note + Save + Undo dans la carte Story State | **fait** | cette reprise |
| P0-4 Diagnostics Qdrant Cloud avec la clé | fait | agent précédent |
| P1-1 boîte de clé Qdrant (état, suppression), repli HTTP natif Tauri | fait | agent précédent |
| P1-1 migration de l'ancienne `qdrant_api_key` vers le store de VectTauri | **fait** | cette reprise |
| P1-2 auto-pin, invalidation de cache, dédoublonnage | fait | agent précédent |
| P1-2 `eventbase_core_facts_max: 0` déclaré dans `defaultSettings` | **fait** | cette reprise |
| P1-3 Standard : hashes, multi-collections, purge, score natif | fait | agent précédent |
| P1-4 cache d'embeddings unique, single-flight isolé | fait | agent précédent |
| P1-5 course de `corpus-stats.js` | fait | agent précédent |
| P1-6 `measurePageCoverage` | fait | agent précédent |
| P2-1 cache StoryArc, Core Facts par IDs, filtre `handleList` | fait | agent précédent |
| P2-2 échantillonnage des pièces, JSON équilibré | fait | agent précédent |
| P2-3 Diagnostics, chaînes plugin, « Simiharit » | fait | agent précédent |
| §4.2 README (10 points) | **fait** | cette reprise |
| H0.3 A/B RRF k=2 vs k=60 | **non fait** | demande un jeu de 30–50 requêtes étiquetées (c'est le RP Recall Lab de H3.2) |

## Ce que la reprise a corrigé dans le travail précédent

L'agent précédent avait laissé `npm test` en échec (5 tests, 1 suite) :

- `src/features/embedding/embeddings-openai.js` (recopié de `core/`) envoyait la clé hors des modules autorisés et
  lisait les erreurs sans `readErrorBody` : 3 invariants de `credential-safety` cassés. Le shim avait déjà un chemin
  sûr (`fetchAuthorizedOpenAiBatch`) : Custom / Electron Hub passent maintenant par lui, et le doublon est supprimé.
- `interceptor-master-switch` et `embedding-on-key-profiles` encodaient l'ancien comportement (P0-3, P2-3) : mis à jour.
- `chunk-visualizer` : le module passe par le barrel `collections`, qui atteint les secrets de l'hôte ; le test le stubbe.

## Limites restantes

- Standard : Summarizer Injection lit la collection clé par clé au premier tour d'une session (ensuite en mémoire).
- Une clé Qdrant déjà déplacée dans les secrets TauriTavern par une ancienne version doit être recollée une fois.
- Qdrant Cloud sans `fetch` HTTP natif exposé par l'hôte reste soumis au CORS du cluster.
