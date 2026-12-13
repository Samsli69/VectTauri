# Lot B — Correctifs des P1/P2 préexistants confirmés (design)

**Statut :** approuvé par l’utilisateur (« go », 2026-12-12) après présentation du découpage. Branche `feat/audit-phase0-20261212` (déjà poussée/mergée sur main via PR #1 squash `e1a6e13d` — le Lot B repart de `main` : nouvelle branche `feat/lot-b-bugfixes` à créer à l’exécution depuis `origin/main`).
**Source :** chasse aux bugs ×49 (`.superpowers/sdd/2026-12-12-phase0-audit-repairs/bug-hunt-01..49.md`), triage présenté le 2026-12-12. Plan : `docs/superpowers/plans/2026-12-12-lot-b.md` (Task 1..15).

## Périmètre

Tous les **P1 confirmés** et les **P2 destructifs/coûteux confirmés** des hunts, hors : (a) déjà corrigés Lot A ; (b) Phase 1 (fenêtres adaptatives, routage smallest-model, ledger complet au-delà du compteur du breaker) et Phase 2 (banc de pertinence, tokenisation requête unifiée A1/A2, budget d’injection global, MMR) — tracés, pas rouverts ; (c) comportements documentés assumés de l’API publique hors le périmètre `search`/`registerMessageSource` ci-dessous.

| Task | Correctif | Hunts |
|---|---|---|
| 1 | Stop signalé aux appels liens en vol + rechecks stores après abandon | 30#2, 13 P2-4/P2-6 |
| 2 | Stop signalé clés LoreBase + Entity-Lore (sauve après recheck) ; timeouts routes LoreBase écritures | 32#2, 33 F4, 06#2 |
| 3 | Stop extraction manuelle + insert signalé ; backoff `retry.js` abortable | 17#1, 24#2, 04#2 |
| 4 | StoryState : pending par delta, curseur = messages réellement inclus, coalescence busy, checkpoint rebuild, signal+file, feature `storyState`, listener textarea | 28 (tous), 06#5 |
| 5 | Breaker LLM par connexion+modèle + usage visible (`reasoning_tokens`, `cutReason`/`finishReason` au rapport) ; overrides `reasoningEffort:null` bornés par le breaker | 29#3, 17#3, 25#1/#2 |
| 6 | Rate-limit : défaut 60/min, réserve urgente redimensionnée (demande réelle/tour), `Retry-After` honoré (retry vectoriel + query), tests de connexion via les files | 27#1/#2/#4/#5, 24#4 |
| 7 | Verrou tokenizer réel : tamponner le mode **effectivement utilisé**, échec loader visible avant encodage A3, timeouts loaders, cache corpus clé=mode, mode effectif journalisé | 42#1/#4/#5, 43#2 (partie log) |
| 8 | Fork : édition d’un copié ne crée plus de doublon UUID/numérique ; change numbers : pas de réutilisation après restart, `removed` après delete réussi pour tous points | 49#1/#2/#3 |
| 9 | Validation d’import collection : `chunk.metadata` typé/allowlist, listes StoryArc typées, `entityLore` sanitisé, `text` non-string en erreurs propres (pas de throw validateur) | 37#2/#3/#4/#5 |
| 10 | Text-cleaning : garde ReDoS runtime sur tous les chemins (motif élargi `{m,n}`, non-capturants), caps import fichier/patterns/champs, caps `pickFiles` restants | 38#1/#2/#4 |
| 11 | Extracteur : cap 3 **après** validation (invalides ne consomment pas les places, item null ne jette pas), tronqué sans finish_reason détecté, dates `DateTime` validées par round-trip, ordre intra-fenêtre = ordre du chat, parseur 1er-item seulement | 16#1/#2/#3/#4/#5 |
| 12 | Init isolée par étapes (`safeStep`), saves migrations non-fatals, sanitizer des formes settings corrompues en tête d’init, mock boot complété (`KEY_SLOTS`/`rememberBuiltinKey`) | 46 F1/F2/F3, 05#1/#2/#5 |
| 13 | Dédup Jaccard : comparaison normalisée (NFC + pliage accents pour comparaison, alias résolus via merges dans le chemin retrieval), frontières entity-core (bloquer chiffres/`_` en latin, `iu` scripts casés, gardes `holdsName`) | 15#2/#4/#5 |
| 14 | Public API : `search()` avec `owner` obligatoire + log lifecycle + cap texte + lecture du slot de réutilisation sur clé exacte ; `registerMessageSource` : copies gelées, caps sources/expansion, dédup | 35#2/#3, 36#5, 14#4 |
| 15 | CI/tests résidus : seuils relevés au réel (branches/functions), gui-dna-sync en CI (checkout épinglé mvu-helper), e2e respecte l’env + fail-fast, stubs mocks 13+42+1 | 10#2/#3/#4/#5 |

## Décisions (utilisateur « go » sur la proposition présentée)

1. **Rate-limit défaut = 60 appels/min** (fenêtre existante, 0 = désactivé toujours possible en réglage). La réserve urgente est redimensionnée sur la demande réelle d’un tour, calculée depuis les sites d’appel, pas un nombre deviné.
2. **Public API `search()`** : `owner` obligatoire + journalisation + cap de texte + réutilisation sur clé exacte ; **pas** de popup par appel (compat extensions tierces). Les lectures simples restent comme documenté. `registerMessageSource` : durcissement interne (copies/caps), pas d’UI de consentement dans cette vague.
3. **Circuit-breaker** : s’ouvre après 5 échecs consécutifs par clé (connexion, modèle) pour 60 s, 1 essai half-open ; `invalid_model_config` ouvre immédiatement jusqu’à changement du fingerprint (provider+modèle). Paramètres dans le plan, pas en réglages UI cette vague.
4. **Change numbers multi-processus** : pas d’incrément atomique dispo côté Qdrant client — la vague corrige la **réutilisation après restart** et le journal `removed` (tous points, après delete réussi) ; la collision inter-onglets reste une limite documentée au code (pas de promesse nouvelle).
5. **Ordre d’exécution** : vague 1 parallèle (Task 1,2,3,5,10,11,13,14 — fichiers disjoints) ; vague 2 (Task 4 après 5 pour l’enum, Task 6 après 3 pour `retry.js`, Task 7 puis 12) ; vague 3 (Task 8 après 7 sur `builtin-qdrant.js`, Task 9 après 8 sur `collection-export.js`, Task 15 en dernier sur les tests).

## Contraintes globales

TDD strict ; mesures réelles §2bis quand applicables (serveurs pendus locaux pour stop/timeouts, Qdrant2/Ollama pour fork/mixte, harnais compteurs PNG-like pour ReDoS) ; aucun renommage public sauf l’exigence `owner` de `search()` (documentée au rapport + Doc/developers/public-api.md mis à jour dans Task 14) ; suite complète stricte verte au gate de vague ; push de la branche Lot B seulement après gate, merge sur feu vert séparé.
