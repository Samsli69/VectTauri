# Audit IA de VectTauri — dossier de livraison

**Projet audité :** VectTauri 2.0.0 — extension de mémoire pour TauriTavern / SillyTavern  
**Commit de référence :** `301c129eba4b7ec2678a8035170ed4ab19150fa3` (1er janvier 2027)  
**Date de l'audit :** 2 janvier 2027  
**Nature :** audit technique et pédagogique, multi-agents, avec vérification contradictoire indépendante. Aucun fichier de code, test, configuration ou manifeste n'a été modifié.

## Outils reproduits

| Fichier | Rôle |
|---|---|
| [`outils/verifier-references.mjs`](outils/verifier-references.mjs) | Contrôle automatique des références `src/...:lignes` citées dans les sections : presence du fichier, borne supérieure et ordre des lignes. Commande depuis la racine du dépôt : `node audit-ia/outils/verifier-references.mjs`. Résultat final : 2 290 références, 0 problème. |

## Livrables principaux

| Fichier | Contenu |
|---|---|
| [`RAPPORT-AUDIT-IA-VECTTAURI.md`](../RAPPORT-AUDIT-IA-VECTTAURI.md) | Rapport complet, éditable : 13 chapitres, diagrammes intégrés, références de code et matrice de vérification. |
| [`RAPPORT-AUDIT-IA-VECTTAURI.pdf`](../RAPPORT-AUDIT-IA-VECTTAURI.pdf) | Même rapport, mis en page pour lecture/impression, avec sommaire cliquable et pagination. |
| [`RAPPORT-AUDIT-IA-VECTTAURI.html`](../RAPPORT-AUDIT-IA-VECTTAURI.html) | Version HTML autonome (images et diagrammes intégrés). |
| [`SYNTHESE-AUDIT-IA-VECTTAURI.pdf`](../SYNTHESE-AUDIT-IA-VECTTAURI.pdf) | Synthèse exécutive autonome, pour une lecture rapide. |
| [`SYNTHESE-AUDIT-IA-VECTTAURI.md`](../SYNTHESE-AUDIT-IA-VECTTAURI.md) | Source Markdown de la synthèse. |
| `audit-ia/diagrams/` | 21 diagrammes principaux en `.mmd`, `.svg` et `.png` (C4, cas d'utilisation, séquences, Merise), plus 4 sources C4 natives conservées pour traçabilité et un [`README.md`](diagrams/README.md) d'index/validation. Archive : [`DIAGRAMMES-AUDIT-IA-VECTTAURI.zip`](DIAGRAMMES-AUDIT-IA-VECTTAURI.zip). |
| `audit-ia/sections/` | Chapitres sources, rapports de vérification indépendants 12b/12c/12d et brouillons de travail. |
| `audit-ia/evidence/` | Journaux d'exécution de `npm test` et `npm run test:coverage`. |
| [`index-preuves.csv`](index-preuves.csv) | Index tabulaire d'affirmations clés, preuves, statuts et limites. |
| [`12b-verification-sections.md`](sections/12b-verification-sections.md), [`12c-verification-sections.md`](sections/12c-verification-sections.md), [`12d-verification-coherence.md`](sections/12d-verification-coherence.md) | Travaux de vérification indépendants sur 05/07, 06/08/09 et la cohérence/exhaustivité du rapport. |

## Ce que le rapport couvre

- **Concepts d'IA** : RAG, embeddings, similarité, recherche vectorielle/ANN, BM25+, sparse vectors, RRF, re-rank pondéré, diversité, extraction structurée, extraction consciente de la mémoire, planification Agent Mode, routage et liens StoryArc, Story State, Jev, LLM-as-a-judge, métriques Recall Lab, budgets, caches, files, replis et défense des blocs mémoire.
- **Architecture** : C4 niveaux 1, 2 et 3 (contexte, conteneurs, composants de l'extraction, de la récupération, de LoreBase et des mémoires dérivées).
- **Comportement** : cas d'utilisation, séquences (démarrage, extraction, réponse, Agent Mode, LoreBase, Living Lore), invariant transverses.
- **Ordre d'exécution** : démarrage, auto-sync, interception avant réponse, scan World Info, après-réponse, vectorisation manuelle, suppressions et échecs.
- **Fonctionnalités** : EventBase, Agent Mode, StoryArc, LoreBase/Jev, Entity-Lore, Living Lore, Story State, Core Facts, Last retrieval, Summarizer Injection, Ghosting, Exact Quotes, Try-it preset, Preview memory, Compress older StoryArc events, Recall Lab, banc LoreBase, Diagnostics, API publique, outils agent, commandes slash, Database Browser.
- **Données** : MCD/MLD Merise reconstitués, dictionnaire de données, stockage réel (settings JSON, Qdrant, Vectra, chatMetadata, lorebooks) et limites de la reconstitution.
- **Évaluation critique** : forces, limites, écarts README/code, priorités et feuille de route.

## Vérification exécutée

| Contrôle | Résultat |
|---|---|
| `npm test` sur le commit audité | **Réussi**, code de sortie 0 ; 411 fichiers verts, 1 ignoré ; **7 719 tests réussis, 6 ignorés** ; 2 avertissements ESLint, 0 erreur |
| `npm run test:coverage` | **Réussi** ; lignes 90,13 %, branches 83,62 %, fonctions 93,15 %, instructions 89,07 % ; 48 planchers critiques tenus ; 10 modules UI/mountless signalés |
| Tests ciblés rejoués par les auditeurs | 423 tests (extraction), 431 (infra), 759 (retrieval), 1 791 (lore), 142 + 39 (Recall Lab / reçu) — tous verts |
| Contrôles d'import d'hôte | **Non exécutés** faute de checkout SillyTavern (`ST_ROOT`) |
| Fournisseur LLM, Qdrant, TauriTavern réels | **Non exécutés** : tests sur hôtes/backends simulés |
| Code applicatif modifié | **Non** : uniquement des fichiers d'audit et rapports non suivis |

Journaux : [`evidence/npm-test.log`](evidence/npm-test.log), [`evidence/npm-test-coverage.log`](evidence/npm-test-coverage.log).

## Limites de l'audit

1. La qualité **réelle** des souvenirs extraits, des réponses RP et de la sélection de lore n'est pas mesurée par une évaluation de bout en bout ; les résultats historiques Recall Lab sont documentés mais non rejoués et leurs rapports ne sont pas dans le dépôt.
2. Aucun fournisseur LLM, embedding ou Jev réel, aucun Qdrant réel et aucun hôte TauriTavern réel n'ont été appelés.
3. Les tests d'import d'hôte et la suite Playwright e2e n'ont pas été exécutés dans cet audit.
4. Les diagrammes C4 sont rendus en flowcharts (la syntaxe C4 native de Mermaid est conservée mais son rendu automatique est illisible sur ces graphes denses) ; les MCD/MLD sont une reconstruction conceptuelle, pas un schéma SQL.
5. Le rapport décrit le commit `301c129e` ; toute modification postérieure peut décaler les références de lignes.

## Reproduire

```bash
git checkout 301c129eba4b7ec2678a8035170ed4ab19150fa3
npm ci
npm test
npm run test:coverage
```

Les commandes ci-dessus reconstituent les contrôles du projet. Le rapport et sa synthèse ont été assemblés à partir des sections et diagrammes du dossier ; leurs sources restent disponibles pour réédition.

## Organisation du dossier

```text
audit-ia/
├── README.md                  ce fichier
├── index-preuves.csv          index des preuves clés
├── evidence/                  journaux de tests et couverture
├── sections/                  chapitres, annexes de vérification, brouillons
├── diagrams/                  21 diagrammes + sources C4 natives + index
└── diagrams/native-c4/        4 sources C4 natives (non publiées en image)
```

Le rapport principal est la source de lecture recommandée ; `audit-ia/sections/` conserve les versions détaillées et les travaux de vérification pour qui veut remonter à la preuve.
