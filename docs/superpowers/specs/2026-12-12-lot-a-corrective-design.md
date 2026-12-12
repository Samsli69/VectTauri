# Lot A — Vague corrective post-bug-hunt (design)

**Statut :** approuvé par l’utilisateur le 2026-12-12 (« lance la vague corrective, plan, plan d’implémentation et sdd avec reviewer TOUT en multi agent »), après la chasse aux bugs ×49 (notes `bug-hunt-01..49` dans le workspace SDD `.superpowers/sdd/2026-12-12-phase0-audit-repairs/`).
**Branche :** `feat/audit-phase0-20261212` (même branche Phase 0, HEAD de départ `54653ed8`). Aucun merge sur `main` dans cette vague ; push borné de la branche après gate final (déjà autorisé).
**Plan :** `docs/superpowers/plans/2026-12-12-lot-a-corrective-wave.md` (Task 1..10 = W1..W10 ci-dessous).

## Périmètre (uniquement les bloquants pré-push)

Le triage de la chasse a classé ~420 findings bruts. Le Lot A ne couvre que : le **P0 CI**, les **incomplétudes/régressions Phase 0 confirmées**, et les **destructifs/silencieux P1 confirmés** des hunts. Tout le reste (circuit-breakers, budgets LLM, tokenisation requête unifiée, banc de pertinence, consentement Public API documenté assumé, multitenancy M2, payload M9) reste au backlog Phase 1/2 déjà tracé — cette vague ne l’ouvre pas.

| # | Correctif | Bugs sources | Fichiers principaux |
|---|---|---|---|
| W1 | CI eslint : ignorer `SillyTavern/**` dans le workspace | hunt 10 P0 | `eslint.config.js` (+ `.gitignore` si lien symbolique de test) |
| W2 | T6 fini : poinçon par enregistrement (Standard), provenance préservée au fork/import (pas de re-stamp modèle courant), filtre drop aussi sur le chemin plugin Node, registre vectra non destructif | hunts 03#1/#2/#5, 21#2, 45#4/#5 | `builtin-similharity.js`, `standard.js`, `builtin-qdrant.js`, `qdrant.js`/`vector-api.js`, `collection-export.js` (insert) |
| W3 | Import : purge initiale `false` honorée ; rollback restaure `eventbaseProgress` | hunts 02#1/#2, 37#1 | `collection-export.js` |
| W4 | Discovery : `madeForNewChat` effacé sur absence définitive (404) ; probe routée sur le backend de l’entrée registre, pas les réglages courants | hunts 48#2/#3, 22 (probe) | `collection-loader.js`, `collection-metadata.js`, `standard.js`/`qdrant.js` (routage probe uniquement) |
| W5 | Dédup identité : garde `event_id:""` (plus d’effondrement total), keeper par similarité cosinus (`eventSimilarityOf`), identité normalisée `String()` | hunts 15#1/#3, 11 B11-03, 01 F02 | `eventbase-retrieval.js`, `eventbase-search.js` (réutiliser) |
| W6 | Compaction : transférer les pins Core Facts des repeats vers leurs remplaçants (même motif que le live `movePinsOffReplacedEvents`) | hunt 18#1 | `eventbase-store.js` / `eventbase-event-edits.js` (chemin compaction) |
| W7 | Planner : vérifier `liveCollectionIds` AVANT l’appel LLM payé | hunt 29#1 | `agentic-retrieval.js` |
| W8 | PNG : borne totale par fichier sur les chunks texte (tEXt incluse), pas seulement par tentative zTXt | hunt 38#3 (T10 incomplet) | `png-export.js` |
| W9 | Corpus-IDF : repli IDF pour terme absent de la map corpus (titre/tags-only ne tombent plus à 0) | hunts 43#1, 08#4 | `bm25-scorer.js` (+ `corpus-stats.js` si la voie choisie l’exige) |
| W10 | Export tronqué relayé en UI : toasts browser + dialogue d’import lisent `truncated` avant overwrite destructif | hunt 40#3 | `database-browser.js` (+ core testable si le pattern du dossier l’exige) |

## Décisions

- **W2 provenance** : un point qui porte déjà `embeddingSource`/`embeddingModel` garde **ses** valeurs à l’insert fork/import/édition ; le tamponnage « modèle courant » ne vaut que si absent. Le header d’export ne doit pas déclarer le modèle courant comme celui des vecteurs (par chunk ou champ absent — l’implémenteur choisit la forme compatible avec `canUseVectors`, en la documentant). Registre vectra : garder `entry.model` pour compatibilité des consommateurs existants, ajouter les modèles vus en **ensemble additif** plutôt qu’écrasement — les consommateurs actuels (`grep entry.model`) priment sur la forme.
- **W9 repli IDF** : plus petit changement correct — terme absent de la map corpus ⇒ IDF de repli (plancher δ de la formule ou df locale des candidats, au choix motivé par le test : un terme titre-seul doit scorer > 0 de façon comparable au mode local, sans gonfler les termes ubiquitaires présents dans la map). Pas de changement de forme des corpus-stats dans cette vague sauf justification au rapport.
- **W4 absence définitive** : seul un **404 explicite** (pas un 5xx, pas un timeout, pas une liste vide ambiguë) efface `madeForNewChat` sur une collection jamais vue ; l’exemption cleanup reste tant que l’absence n’est pas définitive.
- **W10 UI** : si le code du browser n’est pas testable unitairement en l’état, extraire un helper pur minimal dans le style du dossier (les `*-core.js` existants) plutôt que d’ajouter un test DOM fragile.
- **Ordre d’exécution** (conflits de fichiers) : vague parallèle 1 = W1, W5, W6, W7, W8, W9, W10 (zones disjointes) ; vague 2 = W2 puis W3+W4 en parallèle (W2 touche `standard.js`/`collection-export.js`, W3 `collection-export.js`, W4 `collection-loader.js` — W3/W4 après W2 pour éviter les conflits d’arbre partagé).
- **Push** : après Lot A revu + `npm test` strict frais vert, push borné de la branche puis vérification du job CI réel `phase0` (preuve §2bis T13). Aucun merge sans feu vert séparé.

## Contraintes globales

TDD strict par tâche ; aucun renommage public ; aucune dépendance nouvelle ; mesures réelles où le §2bis Phase 0 l’exige (W1 : reproduction eslint avec ST dans le workspace ; W2 : double modèle Ollama réel même dimension ; W8 : flux compteur sans allocation ; W9 : sonde titre-seul corpus vs local) ; suite complète verte avant le gate final de vague.
