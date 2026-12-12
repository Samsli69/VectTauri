# Phase 0 — Correctifs d’audit (bugs de sémantique, données, sécurité minimale) : conception

**Statut :** en attente du feu vert de l’utilisateur avant exécution (SDD). Aucun code écrit à ce stade.
**Date :** 2026-12-12. **Branche cible (à créer à l’exécution) :** `feat/audit-phase0-20261212` dans un worktree isolé.
**Source normative :** `vecttauri-research/reports/Audit VectTauri extension LLM.md`, §12 Phase 0 (lignes 2226-2240), findings détaillés §4/§6/§7/§8. Notes brutes : `vecttauri-research/research_notes/Audit VectTauri extension LLM/01..10`.

## 1. Intention et périmètre

La Phase 0 répare **ce que les scores prétendent être** et les pertes de données/sécurité minimale prouvées par l’audit. Elle ne calibre rien (pas de banc, pas d’A/B : Phase 2), ne réduit pas les coûts LLM (Phase 1), et ne change ni l’API publique (`VectFox`, `vectfox_*`, `/vf-*`), ni le namespace de settings (`extension_settings.vecttauri`), ni le schéma d’événements 1.4.

**Dans le périmètre :** items 0.1 à 0.11 de la roadmap du rapport, découpés en 14 tâches revoyables (T0 préflight amont + T1–T13).

**Explicitement hors périmètre** (constaté à l’audit, traité plus tard ou ticket séparé — ne pas « en profiter pour ») :
- M2 (sentinel tokenizer multitenancy), M9 (payload `type/sourceId` écrasés), M10 (toggle multitenancy sans migration), M11 (amplification retries, bornée en Phase 1 item 1.4) ;
- S2/S3 (clés en clair dans le store — design assumé du shim WebView), S5 (monkey-patch `fetch`), S6/S7 (consentement Public API), S8 (XSS `toastr` suspect, non vérifiable sans hôte), S12 (ReDoS text-cleaning), S15 (validation d’import inégale, sauf la partie import collection traitée en T5) ;
- Q1 (fichiers géants), Q3/Q4 (baseline jscpd, code mort), R1/R2/R3/R5 (robustesse hôte large) ;
- tokenisation requête A1/A2 (Phase 2, alternative 1), divergence RRF k=2/k=60 (Phase 2, A/B), MMR, BM25F (Phase 2) ;
- findings 01-4 (troncature silencieuse du corpus-IDF à 10 000 chunks : seul le correctif `avgLen` brute de T2 est en périmètre, pas le warning de troncature) et 01-8 (rappel A2 borné à l’univers ANN + fusion réordonnée) : confirmés à l’audit, hors Phase 0 (Phase 2, alternatives 4 et 3).

## 2. Décisions par item

### T0 — Préflight amont (item 0.11, vérification sans code)
Avant tout correctif hérité : `git fetch vectfox`, compter `HEAD..vectfox/Dev`, et pour chaque fichier touché par T1–T13, vérifier si l’amont a déjà corrigé le même défaut (sujets de commits + diff borné). **Décision :** si un fix amont existe et tient sur notre arbre adapté, le porter tel quel (avec attribution) plutôt que réimplémenter ; sinon implémenter localement et le noter « à reporter en amont » dans le ledger SDD. Si le fetch échoue (réseau/SSH), consigner l’échec et continuer avec les preuves locales (blame) — ne pas bloquer la phase.

### T1 — Échelle du rerank natif Qdrant (0.1 ; findings 01-1, 01-10)
Constat : la formule native multiplie le poids « cosinus » par `$score`, score de fusion RRF k=2 (max ~0,67 en double rang 1, ~0,33 en simple), donc les poids affichés ne signifient pas la même chose en JS et en natif (`builtin-qdrant.js:1098-1112`, `rrfScoreScale` jamais envoyé, défaut 1).
**Décision :** `rrfScoreScale = 3.0` par défaut (le rang 1 d’une seule jambe vaut 1/3 × 3 = 1,0), **envoyé par le client** comme constante dans `rerankParams` (`eventbase-retrieval.js:691-698`, pas de setting UI en Phase 0), lu côté builtin avec ce défaut quand absent. Alternative écartée : lookup cosinus parallèle façon plugin (`qdrant.js:986-1065`) — impossible proprement dans une formule Qdrant serveur (le cosinus externe n’est pas injectable dans `$score`), et le plugin ne le fait qu’en réordonnant côté client, ce que le chemin natif ne fait pas.
**Validation obligatoire :** mode comparaison JS-vs-natif sur corpus fixe, Spearman > 0,95 (critère du rapport). Si le critère échoue après échelle, le reviewer arrête la tâche et la décision est ré-arbitrée (repli : abandon du rerank natif par défaut) — pas de tuning silencieux supplémentaire.
**Complément (01-10) :** aligner les champs manquants — côté formule, un point sans `importance`/`source_window_end` ne doit pas être exclu par les filtres natifs alors que le JS le conserve (`retrieval.js:818`, `:504-505`). Décision (builder-check) : retrait des deux filtres durs natifs ; les écarts résiduels de scoring sur champs absents (JS : importance absente = 5/10 à `retrieval.js:863`, `windowEnd` absent = 0 à `:76` ; natif : `exp_decay`/division sur champ absent) sont acceptés et dits — l’équivalence réelle est jugée par le Spearman de la mesure 4bis, pas par le test de forme de requête (qui ne prouve que la forme du filtre, le mock Qdrant ne évaluant pas la formule).

### T2 — Vraie TF du BM25 client (0.2 ; finding 01-2)
`indexDocuments` (`bm25-scorer.js:505-528`) tokenise avec `dedupe=true` par défaut ⇒ tf≡1 en contenu, saturation k1 inopérante. **Décision :** passer `dedupe:false` pour titre/tags/contenu dans `indexDocuments` (comme l’encodeur sparse `sparse-vector-encoder.js:57-68`), **sans** toucher au tokenizer de requête (Phase 2) ni à `tokenize()` par défaut (autres appelants). Impact mémoire/temps : attention, `dl` devient la longueur réelle alors que `avgDocLength` de corpus-stats est calculé sur tokens dédoublonnés (`corpus-stats.js:227,267`) — la normalisation de longueur serait biaisée quand les stats corpus sont fournies. Décision (builder-check) : `avgLen` sur longueur **brute**, `df` toujours dédoublonné. Test : documents où seule la fréquence d’un terme varie doivent changer le score de façon monotone et bornée (saturation).

### T3 — Poids coercés dans le scoring JS (0.3 ; finding 01-5)
Standard sans plugin : `effectiveCosine=0` et redistribution calculées (`eventbase-retrieval.js:671-684`) puis ignorées par `rawWeights` (`:825-831`). **Décision :** le scoring JS consomme les poids coercés déjà calculés (source unique), et `debug.weights` rapporte les poids appliqués. Test : backend à scores 0 → poids rapportés = poids appliqués, ancre non surpondérée.

### T4 — Changement de serveur Qdrant (0.4 ; finding M1)
Les inputs host/port/URL (`settings-panel.js:1065-1088`) ne réinitialisent pas le backend, contrairement au toggle cloud (`:1046-1052`) ⇒ écritures sur l’ancien serveur. **Décision :** appeler le même `resetBackendHealth()` sur changement de host/port/URL ; clé du cache sentinel tokenizer = collection **+ URL de base** (`tokenizer-lock.js:22,33-49`). Test : changer l’URL ré-initialise registre + transport (instance recréée).

### T5 — Import overwrite restaurable + export tronqué visible (0.6 ; findings M4, M5)
Aujourd’hui : purge puis insert, échec mi-lot = collection partielle sans restauration (`collection-export.js:620-628,746-762`) ; export tronqué à 50 000 sans avertissement (`:98`).
**Décision :** (1) avant purge, capturer un snapshot de rollback des points existants via le chemin d’export existant (borné par la même limite, signalé si tronqué) ; collection **absente** = snapshot vide, on procède ; erreur réelle de capture = **aborter avant de toucher** à la collection ; si le snapshot est tronqué (>50 000) et l’import est en overwrite, refuser la purge avec message explicite (faux positif « exactement 50 000 » assumé) ; (2) en cas d’échec d’insert **ou d’arrêt utilisateur**, purger le partiel puis réinsérer le snapshot (warn si le rollback est lui-même interrompu) ; (3) l’échec reste rapporté à l’utilisateur (pas d’avalement). Alternative écartée : collection staging + rename — les sémantiques de renommage diffèrent selon backend (builtin Standard/Qdrant/plugin) et le risque de divergence dépasse le bénéfice pour cette phase.
Export : si le retour atteint la limite, avertissement explicite + champ `truncated` dans le rapport d’export. Tests : import interrompu mi-lot (backend mocké en échec) → collection d’origine intacte ou partiel purgé proprement ; export à la limite → avertissement présent.

### T6 — Filtre du modèle d’embedding à la requête (0.7 ; finding M3)
Changement de modèle à dimension égale = vecteurs périmés scorés en silence. Seul LoreBase compare déjà (`lorebase-vectors-core.js:120-146`, référence à suivre).
**Décision :** Qdrant — `queryCollection` filtre sur le payload `embeddingModel` déjà écrit (`builtin-qdrant.js:708-709`) égal au modèle courant ; Standard builtin — comparer le modèle stocké associé aux vecteurs (registre/payload existant, à inspecter par l’implémenteur) avant scoring ; dimension différente : déjà protégé côté Qdrant, rendre le cas Standard natif (collection vide silencieuse) **visible** dans le résultat de recherche (compteur d’ignorés, pas de toast par requête). Test : A→B même dimension → rerank refusé/ré-embedding forcé selon le chemin, jamais de score absurde injecté.

### T7 — Vendoring de jieba classique (0.8a ; finding S1)
`bm25-scorer.js:36,79` importe un module distant sur branche mutable `gh-pages`. **Décision :** vendorer les fichiers du module jieba classique sous `src/vendor/jieba-classic/` en suivant exactement le pattern déjà vendorisé de `jieba_tw` dans le même fichier (`:43-45`, chargement paresseux, repli Intl si échec) ; supprimer l’URL CDN du code. Les fichiers sont téléchargés **une fois, à l’exécution**, depuis l’URL actuelle, avec taille + sha256 consignés dans le ledger (provenance). Aucune autre dépendance nouvelle. Test : grep « cdn.jsdelivr » absent de `bm25-scorer.js` ; mode `jieba` charge le module local (test d’injection du chargeur existant).

### T8 — Drain des clés legacy custom/electronhub (0.8b ; finding S4)
`embedding_custom_api_key` / `embedding_electronhub_api_key` sont prioritaires en clair (`builtin-embedding.js:254,279-280`) et jamais migrées. **Décision :** ajouter ces deux champs à `migrateLegacyApiKeys` (`src/shared/api-keys.js:238-451`) comme les autres champs legacy (migration vers le slot secret, suppression du plaintext, toast si la sauvegarde échoue — pattern existant `:438-448`), et cesser de les lire en priorité une fois migrés. Test : settings hérité contenant ces champs → migrés et absents après migration ; invariant `credential-safety` étendu au runtime.

### T9 — Durcissements données/store (0.9a ; findings M6, M7, R4)
- M6 : `madeForNewChat` posé (`new-chat-auto-sync.js:25`) jamais effacé ⇒ métadonnées/locks zombies. Décision : l’effacer au premier nettoyage qui a constaté la collection réelle (ou à la désinscription), en gardant l’exemption du cleanup pendant la fenêtre de création.
- M7 : les `global*` du store builtin mutent `extension_settings` sans `saveSettingsDebounced` (`builtin-store.js:297-331`). Décision : même sauvegarde débouncée que `registerCollection` (`collection-loader.js:150-152`).
- R4 : probe du store TT — ne pas jeter le candidat `api.extension.store` si `chat()` jette (`builtin-store.js:46-64`), et ne pas garder un `null` à vie : ne mettre en cache que les résolutions **positives** (re-sonde tant qu’absent). Tests unitaires sur `builtin-store` (factory qui jette, API apparaissant après le premier appel).

### T10 — Durcissements pure-function/UI mineurs (0.9b ; findings S11, S13, R7, R8)
- S11 : borne de sortie de décompression PNG dans `png-export.js:157-207` (abort au-delà d’un plafond lié à la taille d’entrée attendue) + validation des bornes dans `parseChunks`.
- S13 : dumps de contenu chat en `warn` → `trace` gaté (`standard.js:383`, `eventbase-extractor.js:479,573`, `llm-provider-call.js:669` — ce dernier déjà rédigé, aligner quand même la convention du logger `log.js:9-16`).
- R7 : `escapeHtmlAttribute` (`html-escape.js:29-32`) aligne son contrat sur `escapeHtml` (`String(value ?? '')`).
- R8 : sweep diagnostics (`production-tests.js:42-60`) — snapshot des collections `vf_test_*/VectFox_diag*` **existant avant le run**, ne purger que celles créées pendant le run.
Chaque sous-item a son test unitaire ; aucun comportement utilisateur ne change hors crashs/violation de convention évités.

### T11 — Confirmations slash commands + timeouts fetch collections (0.9c ; findings S14, R6)
- S14 : `/vf-search` et `/vf-enable off` confirment avant action, en réutilisant le pattern existant de `/vf-sync`/`/vf-vectorize` (`confirmPopup`, Cancel par défaut) — y compris quand la commande vient d’un script tiers.
- R6 : timeout sur les fetchs collections/browser sans borne (`collection-loader.js:528,735,763,814`, `collection-export.js:89`, `chunk-visualizer.js:146,222`) via le pattern de signal déjà utilisé ailleurs (`AbortSignal.timeout`), valeur alignée sur les chemins builtin bornés (60 s).
Tests : commande sans confirmation refusée → aucun appel modèle ; fetch pendu → erreur bornée dans le délai.

### T12 — Coercion `validateLLMConfig` (0.10a ; probe §5.5 des tests)
`validateLLMConfig` (`llm-config-validation.js:20,26,38`) jette `TypeError` sur settings non-string au lieu de retourner `{ok:false}` (reproduit par probe 3/3 en échec pendant l’audit). **Décision :** coercion défensive (`String(value ?? '')` / helper `textOf` du fichier s’il existe) sur les trois sites ; le même motif dans `eventbase-extractor.js`/`story-state.js` n’est corrigé que s’il est sur le chemin de la même validation (sinon ticket). Test : la probe de l’audit devient verte sans modifier ses assertions.

### T13 — CI, gates hôte strictes, seuils de couverture (0.10b ; findings Q2, Q6)
**Décision :** (1) `.github/workflows/` : job sur `ubuntu-latest` qui checkoute SillyTavern à côté (`../SillyTavern`, candidat Linux à ajouter dans `tools/sillytavern-folder.mjs`) puis lance `npm test` ; `npm install` reproductible (`npm ci`). (2) Mode strict : quand `CI=true`, les checks `host-imports` et `profile-request-signal` **échouent** au lieu de sortir en SKIP exit 0 ; en local ils émettent un avertissement visible. (3) Seuils de couverture planchers dans la config vitest, calés **sous** les mesures de l’audit (lignes 80,98 % global / 82,27 % hors-vendor ; statements 69,97 %, branches 62,78 %, fonctions 71,77 %) : ex. lines 78, statements 67, branches 60, functions 69 — plancher anti-régression, pas objectif. (4) Le bug `validateLLMConfig` est couvert par T12 (pas ici).
Hors périmètre T13 : e2e Playwright en CI (navigateur + login manuel, non automatisable ici), URL Tailscale codée en dur dans `playwright.config.js` (à traiter avec l’e2e, Phase ?).

## 2bis. Mesures réelles obligatoires (exigence utilisateur, 2026-12-12)

**Principe : aucun correctif n’est « gagné » sur la foi de tests mockés seuls.** Chaque tâche qui touche un comportement mesurable embarque une mesure **avant** (baseline sur le code actuel) et **après** (même protocole), dans un environnement réel, consignée dans le rapport de tâche (commande exacte, environnement, chiffres bruts, pas seulement « vert »).

**Environnements réels requis** (à réunir à l’exécution, avant T1) :
- un **checkout SillyTavern réel** sur cette machine Linux (débloque T13 et les gates hôte, aujourd’hui SKIP) ;
- une instance **Qdrant réelle** locale (binaire ou conteneur) — et une **seconde** pour prouver T4 (split-brain) ;
- **deux modèles d’embedding réels de même dimension** pour T6 ;
- un **export réel d’une collection** (généré par l’extension depuis un chat de test) comme fichier d’import pour T5 ;
- TauriTavern réel pour les vérifications manuelles bornées (T11 confirmations) — si indisponible, la mesure est remplacée par le test d’intégration le plus proche **et l’écart est écrit noir sur blanc** dans le rapport de tâche, jamais masqué.

**Protocole par tâche :**

| Tâche | Mesure réelle avant/après (même protocole des deux côtés) | Instrument |
|---|---|---|
| T1 | Spearman JS-vs-natif + overlap@20 sur une **collection réelle** (chat de test vectorisé), avant échelle vs après | Mode comparaison existant (`eventbase-retrieval.js:524-579`) |
| T2 | Classement BM25 avant/après sur corpus réel étiqueté minimal (30 requêtes jugées à la main sur le chat de test) : Recall@10 | Script de mesure jetable hors `src/` (dans le workspace SDD), données locales uniquement |
| T4 | Deux serveurs Qdrant réels : écrire, changer l’URL dans les réglages, écrire, compter les points sur chaque serveur | `curl` d’inventaire Qdrant avant/après |
| T5 | Import réel d’un export réel interrompu artificiellement à mi-lot : contenu visible avant/après échec vs snapshot | Export généré par l’extension elle-même |
| T6 | Deux modèles réels même dimension : scores de requête avant (absurdes, quantifiés) vs après (0 candidat du mauvais modèle) | Requête réelle via le chemin de recherche, compteurs de mismatch |
| T3 | Recherche réelle avec backend à scores nuls (Standard sans plugin) : `debug.weights` rapportés vs appliqués, classement avant/après | Last retrieval / debug de recherche réelle |
| T7 | Téléchargement réel des fichiers vendorisés depuis l’URL actuelle + sha256 par fichier ; chargement réel du mode `jieba` en navigateur, phrase CJK segmentée | Navigateur (TauriTavern/WebView) ou page de test locale |
| T8 | Boot réel sur settings hérité contenant les deux champs legacy : `settings.json` avant/après migration comparés | Instance réelle avec settings hérité fixture |
| T9/T10/T11/T12 | Suite complète réelle + cas reproduit de l’audit (probe `validateLLMConfig`, zip bomb synthétique bornée, fetch pendu mocké-serveur local) ; **T9-R4 et T11 en TauriTavern réel** (store qui apparaît tard, confirmations popup), sinon écart explicite par sous-item | Tests + serveurs locaux jetables + TauriTavern réel |
| T13 | Job CI réel exécuté (pas seulement le YAML lu) ; à défaut de pouvoir le lancer depuis ce poste, la commande locale équivalente complète | GitHub Actions ou équivalent local documenté |

**Confidentialité :** les chats RP sont des données personnelles. Toutes les mesures restent **locales** ; aucun contenu de chat n’est envoyé à un tiers, les corpus de mesure vivent dans le workspace SDD (git-ignoré) ou en fixtures synthétiques anonymisées quand un chat réel n’est pas nécessaire.

**Honnêteté des chiffres :** si une mesure réelle est impossible (environnement manquant), la tâche ne peut pas être marquée « mesure réelle faite » — le ledger porte la mention explicite et la tâche reste réouvrable. Les chiffres avant/après sont rapportés même quand ils déçoivent (ex. Spearman T1 < 0,95 = arrêt et ré-arbitrage, pas de maquillage).

## 3. Contraintes globales (toutes les tâches)

- TDD strict : test rouge vu échouer pour la bonne raison → implémentation minimale → suite du fichier verte → suite complète verte avant commit.
- Aucun renommage d’API publique ; aucune nouvelle dépendance npm ; fichiers vendorisés uniquement en T7 (provenance consignée).
- `npm test` complet (eslint, knip ×2, jscpd, imports, vitest) vert avant la review finale ; les deux gates SKIP sont attendus en local (ST absent) mais doivent être explicites.
- Un commit par tâche sur la branche de phase, messages au style du repo (`fix: …`, `test: …`), aucun push/merge sans feu vert séparé.
- Chaque tâche : implémenteur frais → reviewer frais (spec + qualité) → boucle de correction bornée → ligne au ledger SDD.

## 4. Risques principaux et parades

| Risque | Parade |
|---|---|
| L’amont a déjà fixé un bug hérité (réimplémentation) | T0 préflight obligatoire, avant T1 |
| Rerank natif : l’échelle 3.0 ne suffit pas au Spearman >0,95 | Critère d’arrêt explicite en T1 ; ré-arbitrage, pas de tuning aveugle |
| Import rollback : snapshot tronqué >50 000 points | Avertissement + `truncated` ; au-delà, l’import refuse de purger sans snapshot complet (choix sûr) |
| Builtin Standard : le modèle d’embedding n’est pas stocké par point | T6 commence par une inspection ; si absent, le filtre se fait au niveau registre de collection, jamais par invention d’un champ |
| CI sans checkout ST exploitable (repo/licence) | T13 doit prouver le checkout dans le job ; si impossible, mode strict seul (échec si SKIP) est déjà un gain |

## 5. Séquence d’exécution (après feu vert)

1. Créer le worktree/branche, installer (ou lier `node_modules`), baseline `npx vitest run` verte consignée. **Provisioning §2bis (étape -1, builder-check)** : réunir les environnements réels avec commandes exactes au ledger (checkout SillyTavern épinglé + `ST_ROOT`, Qdrant×2, deux modèles même dimension présents sur le poste — sinon mention explicite) ; prouver `git check-ignore` du workspace SDD et l’absence de corpus dans `git status` avant chaque commit. **Les mesures 4bis se lisent en Step 0** : baseline sur HEAD propre **avant** tout edit de la tâche, re-mesure après.
2. Workspace SDD + ledger ; commiter spec+plan (`docs(sdd): phase 0 spec and plan`).
3. T0 préflight amont → ledger.
4. T1 → T13 dans l’ordre du plan, chacune : implémenteur → review → fix loop bornée → ledger. Jamais d’implémenteurs en parallèle sur le même arbre.
5. Review globale de branche + `npm test` complet + rapport de clôture à l’utilisateur. **Aucun merge/push** sans feu vert explicite supplémentaire.

## 6. Décisions de l’utilisateur (builder-check, pile « Theirs ») — tranchées le 2026-12-12

1. **Item 0.5 (M8) : INCLURE.** Tâche dédiée ajoutée au plan (Task 14, exécutée juste après T4) : la discovery distingue unreachable/absent sur 5xx et n’élague jamais sur erreur transitoire ; mesure réelle = 500 simulé sur serveur réel, collection conservée (404 réel = élagage inchangé).
2. **Provisioning : BLOQUANT.** La phase ne démarre pas tant que les environnements réels du §2bis ne sont pas réunis et prouvés au ledger. Aucun dispatch d’implémenteur avant cette preuve.
3. **T8 échec de migration des clés : pattern du repo.** Si l’écriture du secret échoue, le plaintext est supprimé et l’utilisateur invité à re-coller (toast existant), comme pour tous les autres champs migrés (`api-keys.js:438-448`).
4. **T6 points sans `embeddingModel` : SCORABLES (compatibilité).** Absent/vide = scoré comme aujourd’hui ; le filtre ne s’applique que quand un modèle est présent et différent. Les collections antérieures au champ ne sont donc pas aveuglées par la mise à jour.
5. **T13 CI réelle : PUSH BORNÉ AUTORISÉ.** Le push de la seule branche de phase (`feat/audit-phase0-20261212`) est autorisé pour déclencher GitHub Actions ; aucun merge, aucun push sur `main` sans feu vert séparé.
