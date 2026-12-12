# Cahier des charges du rapport final — Audit VectTauri extension LLM

Exigence utilisateur (12 déc. 2026) : rapport **complet, exhaustif, clair et compréhensif**. Pas de résumé tronqué.

## Structure imposée

1. **Résumé exécutif** (1 page max) : verdict global, 5 forces, 5 faiblesses majeures, coût LLM en une phrase chiffrée, top 5 actions.
2. **Glossaire en langage clair** : EventBase, BM25, RRF, rerank, Qdrant, A1/A2/A3, embedding, sparse, StoryArc, LoreBase, Entity-Lore, AgentMode, Jev, ghosting, fenêtre, compaction — chaque terme expliqué en 2-3 phrases pour un lecteur non spécialiste, puis le détail technique dans le corps.
3. **Comment VectTauri fonctionne aujourd'hui** (architecture réelle vérifiée dans le code, flux d'un message, flux d'une réponse, les 3 chemins A1/A2/A3).
4. **Bugs** : tableau maître (sévérité P0-P3, preuve file:ligne, scénario, impact, correctif proposé, effort) + détail par bug. Distinguer confirmé / probable / écarté après vérification. Les contradictions entre agents doivent être tranchées explicitement, jamais moyennées en silence.
5. **Tests** : résultats d'exécution réels (chiffres bruts), couverture, zones non testées, ce que les tests prouvent et ne prouvent pas.
6. **Anciens rapports** : ce qui a été fait depuis, ce qui reste ouvert, ce qui est devenu obsolète — sans jamais recommander de refaire du fait.
7. **Choix algorithmiques** : formules actuelles reconstituées, limites, alternatives avec gain/effort chiffrés.
8. **Coûts LLM et réduction déterministe** : inventaire chiffré des appels (par synchro, par réponse), puis plan classé par ROI : chaque mesure avec principe, économie estimée, risque qualité, garde-fou, effort. Aucune recommandation "améliorer le prompt" sans mécanisme mesurable.
9. **Extensions concurrentes** : matrice comparative sourcée, features à piquer (avec effort), features à ne pas copier (avec raison).
10. **Papiers de recherche applicables** : pour chacun — idée en langage clair, application concrète dans VectTauri (module, algorithme), métrique pour vérifier le gain. Trier : à appliquer / intéressant / décoratif.
11. **Features proposées** : backlog priorisé (valeur, effort, risque, dépendances), distingué de la roadmap.
12. **Roadmap priorisée** : Phase 0 (correctifs bugs), Phase 1 (coûts LLM déterministes), Phase 2 (algorithmes/retrieval), Phase 3 (features/papiers). Chaque item : pourquoi maintenant, comment vérifier que c'est gagné.
13. **Limites de l'audit** : ce qui n'a pas été vérifié (E2E réel dans TauriTavern, charges-mémoire réelles, etc.).
14. **Annexes** : inventaire des appels LLM, preuves file:ligne regroupées, sources web/papiers avec URLs.

## Distinction amont VectFox (KritBlade) — ajout utilisateur 12 déc. 2026

VectTauri est un fork de **VectFox de KritBlade** (repris jusqu’à la 4.1.27, branche `VectFox/Dev` `805771b3` ; objet public, événements `vectfox_*`, slash commands `/vf-*` conservés ; settings sous `extension_settings.vecttauri`).
- Chaque bug/feature/choix algorithmique du rapport est étiqueté : **[Héritage VectFox]** (existant amont, éventuellement inchangé), **[Ajout VectTauri]**, ou **[Adaptation]** (amont modifié pour TauriTavern : transport Similharity intégré WebView, Qdrant direct, appels WebView, Story State, Core Facts, Last retrieval…).
- Section dédiée « Dette de fork » : divergence avec upstream, coût de re-port des corrections amont vs corrections locales à reporter, risque que l’upstream ait déjà fixé un bug hérité (vérifier, ne pas « recommander » un fix déjà fait en amont non porté).
- La matrice concurrentielle distingue VectFox amont de VectTauri proprement dit.
- **Trois objets à ne pas confondre** (ajout utilisateur n°2, vérifié via `git remote -v`) : (a) **VectFox** — KritBlade/VectFox, amont originel ; (b) **VectTauri préexistant** — lunarcadedigital/VectTauri (`upstream`), extension déjà existante ; (c) **ce dépôt** — Samsli69/VectTauri (`origin`, extension publiée auditée ici, `main` 59a0030d). Le rapport établit la provenance a→b→c et attribue chaque finding à son origine réelle ; ce qui n'est pas vérifiable pour (b) est dit explicitement.

## Règles de clarté

- Français. Phrases directes. Un finding = un paragraphe : constat → preuve → impact → correctif.
- Les chiffres d'abord (nb tests, nb appels, %), les métaphores seulement pour expliquer.
- Jamais d'affirmation sans preuve (file:ligne pour le code, URL pour le web) ; le "non vérifié" est écrit tel quel.
- Longueur visée : complet plutôt que court. La lisibilité vient de la structure (titres, tableaux, encadrés verdict), pas de coupes.
- Le rapport final est copié dans `vecttauri-research/reports/Audit VectTauri extension LLM.md` ; les notes brutes des 10 agents restent dans le dossier research_notes correspondant.
