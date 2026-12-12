# Audit Domaine 3 — Backends / Transport / Données

> Transcription par le coordinateur du résumé intégral de l'agent explore n°3 (lecture seule, fichier créé par le parent). Aucun bug critique inconditionnel avéré ; plusieurs majeurs conditionnels.

## 🔴 Majeur

**M1 — Changement de serveur Qdrant (host/port/URL) sans reset : écritures sur l'ancien serveur (split-brain).**
Les inputs host/port/URL (`src/features/settings-panel/settings-panel.js:1065-1088`) sauvegardent sans `resetBackendHealth()`, contrairement au toggle cloud (`:1046-1052`). Le registre rend l'instance cachée saine sans ré-`initialize` (`src/features/vector-backend/backend-registry.js:276-305,325-326`) ; le transport builtin garde son `baseUrl` global (`builtin-qdrant.js:39-40,427-434`). Scénario : corriger l'URL → inserts/queries continuent sur l'ancien Qdrant, collections divergentes entre les deux serveurs. Aggravant : le cache sentinel du tokenizer-lock est clé par nom de collection sans URL (`tokenizer-lock.js:22,33-49`, invalidé seulement au purge `qdrant.js:662`).

**M2 — Sentinel tokenizer mono-point en mode multitenancy : purge filtrée puis re-vectorisation impossible.**
Le sentinel CJK est un point unique sans tenant (`builtin-qdrant.js:511-527`), posé au premier insert (`:674-685`), et les purges filtrées l'excluent (must_not `type=_vecttauri_meta`, `:627,1493-1514`). En multitenancy, purger une collection puis la re-vectoriser avec un autre tokenizer CJK échoue à vie avec « Delete and re-vectorize » alors que la suppression a eu lieu ; le premier tenant fige aussi le mode pour tout `vecttauri_main`. (En collections séparées, le purge supprime le sentinel : OK.)

**M3 — Changement de modèle d'embedding à dimension égale : vecteurs périmés silencieux, jamais ré-embeddés.**
Standard builtin : `handleQuery` score les vecteurs stockés en cosinus sans comparer modèle/source (`builtin-similharity.js:473-485,531-543`, registre modèle jamais relu `:260-269`). Qdrant : le payload porte `embeddingModel` (`builtin-qdrant.js:708-709`) mais `queryCollection` ne le filtre pas (`:878-903`). Seul LoreBase compare (`lorebase-vectors-core.js:120-146`). Scénario : modèle A→B même dimension → scores absurdes injectés en mémoire, AutoSync ne ré-extrait pas (tip déjà marqué). Dimension différente : Qdrant protégé (`builtin-qdrant.js:480-482`, `qdrant.js:96-101`) ; Standard natif partitionne par modèle → requête sur collection vide silencieuse (`standard.js:524-528`).

**M4 — Import « overwrite » destructif avant insertion, non atomique.**
Purge de l'existant avant insert (`collection-export.js:620-628`) ; un échec réseau mi-lot laisse une collection partielle sans restauration (seul l'arrêt utilisateur purge le partiel, `:746-762`). L'insert direct backend contourne retry/hedge de `vector-api.js` (timeout unique par lot de 100, `:425-452`). La validation H-3 (`:572-590`, non-fini/dim interne) ne couvre pas ce risque.

## 🟠 Moyen

**M5 — Export tronqué silencieusement à 50 000 chunks** (`collection-export.js:98`, `limit: 50000` ; stats comptent le retour, pas la collection) — perte de données d'export sans avertissement.

**M6 — `madeForNewChat` jamais réinitialisé → métadonnées/locks zombies permanents.** Posé en `new-chat-auto-sync.js:25`, jamais effacé (2 occurrences src). Il exempte du cleanup d'orphelins (`collection-metadata.js:303`) et de l'élagage discovery (`collection-loader.js:682,924-926`) : une collection supprimée côté backend garde métadonnées + `chat_lock_index` à vie.

**M7 — Store builtin : cache négatif permanent + non-persistance du registre global.** `ttStoreOrFallback` garde une résolution `null` pour toute la session (`builtin-store.js:75-81`, reset = hook de test `:94-98`) : résolution TT manquée au chargement → chunkmeta en fallback settings alors qu'ils sont en store TT au prochain chargement. Les `global*` (`:297-331`) mutent `extension_settings` sans `saveSettingsDebounced` (contrairement à `registerCollection`, `collection-loader.js:150-152`) : crash avant sauvegarde → registre builtin perdu, vecteurs présents mais invisibles car `/collections` ne liste que le registre (`builtin-similharity.js:775-815`).

**M8 — Fallback discovery : un 500 transitoire peut élaguer une collection Standard.** `getSavedHashes` rend `[]` sur 500/404 (`standard.js:200-202,222-227`) ; `probeCollection` conclut `exists:false, unreachable:false` (`collection-loader.js:856-872`) → désinscription (`:927-931`), puis `cleanupOrphanedMeta` supprime locks/métadonnées. Le garde-fou « zéro collection » (`collection-metadata.js:314-317`) ne protège pas les listes partielles.

**M9 — Payload Qdrant incohérent à l'écriture : `type`/`sourceId` écrasés par défauts.** `insertVectorsInTurn` étale `...metadata` puis impose `type:'chat'`, `sourceId:'unknown'` faute de `body.filters` (`builtin-qdrant.js:701-717`), or `QdrantBackend.insertVectorItems` n'envoie aucun `filters` (`qdrant.js:382-413`). Tous les points EventBase/LoreBase portent donc de faux `type/sourceId` (impact limité : les filtres internes utilisent `content_type`, avec mapping legacy `sourceId→content_type` `:595-603`).

**M10 — Toggle multitenancy instantané sans migration ni avertissement** (`settings-panel.js:1112-1118`, routage `qdrant-target.js:64-69`) : basculer rend les collections existantes invisibles (0 résultat) tant que re-vectorisation non faite.

**M11 — Amplification de retries réseau.** `request()` Qdrant retente 3× erreurs réseau/429/5xx (`builtin-qdrant.js:221,265-289`) × retry vector-api × hedge 4 tentatives (`vector-api.js:198-353,503-548`) : jusqu'à ~48 tentatives HTTP par lot, handlers hedge continuant en arrière-plan après rejet du caller (`endedByAbort`, `builtin-similharity.js:1132-1139`) — idempotent (upsert par point-id) mais charge latente.

## 🟡 Faible

- **F1 — Purge Standard builtin : échec natif masqué en succès** (`builtin-similharity.js:656-674`, `ok` + warning) : vecteurs natifs orphelins invisibles (fuite redb), slots topK gaspillés à la recréation (jointure par hash `:567-568` protège l'exactitude).
- **F2 — `ensureCollection` ne réconcilie pas la config sparse** d'une collection existante (seule dimension vérifiée, `builtin-qdrant.js:473-495,698-700`) : insert sans `nativeSparse` sur collection sparse (ou inverse) rejeté par Qdrant ; non déclenché par les appelants internes actuels.
- **F3 — Version requise Similharity jamais relue si le manifest échoue au seul probe** (`similharity-plugin.js:58-70,112-127`) → `similharityStanding().isCurrent` faux à vie, purge multitenancy refusée avec message « needs Similharity null… » (`qdrant.js:633-637`).
- **F4 — Collisions sparse FNV-1a 32-bit surestimées « négligeables »** (`sparse-vector-encoder.js:12-13,29-36`) : ~25 % de collision dès 50k tokens uniques — dégradation BM25 silencieuse, pas de perte. (Recoupe agent 10.)
- **F5 — Transport Request-object cassé** : `builtin-transport.js:14-25` reconnaît l'URL d'un `Request` mais ne transmet que `init` (`:34-36`) → corps/signal perdus ; aucun appelant interne (latent, extensions tierces).
- **F6 — Delete/update Qdrant sans scope tenant** : sélecteur par point-id hash (`builtin-qdrant.js:946-949,962-964`) qui rate les points UUID (`tenantPointId`) ; les appelants internes envoient toujours les filtres (`qdrant.js:458-465`) — risque limité aux appelants directs.
- **F7 — Migrations** : (a) pushes forcés écrasent prompt d'extraction custom et compteurs sur toute install n'ayant pas `forced_setting_values_applied` (`settings-migration-forced-values.js:26-39,53-73` ; `index.js:643-648`) — destructif documenté, sans backup ; (b) `migration_eventbase_progress` supprime les stores même pour les chats écartés (`:96-97,126-127`) — mitigé par fallback « fenêtre la plus lue stockée » ; (c) clés génériques ChunkBase (`insert`, `score_threshold`, `top_k` — `settings-migration-chunkbase-settings.js:22-25`) ; (d) `migrateLegacyApiKeys` supprime le plaintext même si l'écriture secret échoue (`api-keys.js:284,364`, toast `:438-448`) — tradeoff sécurité documenté ; (e) préfixe migration `vecttauri_collection_enabled_` vs ancien `vectfox_…` du commentaire (`collection-metadata.js:246,260-261`) — migration possiblement morte.

## ✅ Points sains vérifiés

- **Write-order builtin** : enregistrement avant embedding, filtrage `itemsStillToWrite`, sérialisation par collection, `overtake` sur delete/edit/purge (`builtin-write-order.js:28-104`, usages `builtin-qdrant.js:723-757,923-951`, `builtin-similharity.js:337-405,624-675`) ; hedge Standard neutralisé par `CallQueue` + abort (`standard.js:258-265`).
- **Retries idempotents** : upserts par point-id déterministe (hash ou `tenantPointId` `point-ids.js:41-47`), corps inchangé entre tentatives ; `invalid_model_config`/rate-limit court-circuitent hedge+retry (`vector-api.js:302-307,361-388`).
- **Gardes anti-perte** : refus « zéro collection » du cleanup orphelins, conservation des entrées qdrant non vérifiées (probe + multitenancy sans scan tenants) (`collection-loader.js:661-699,902-911`) ; dimension Qdrant + message actionnable ; tokenizer-lock à l'insert et en hybrid (`tokenizer-lock.js:75-96`) ; unicité hash par lot EventBase (53-bit, `eventbase-store.js:1550-1563`) ; fork refuse vecteurs manquants/modèle divergent (`eventbase-fork.js:194-204`) ; import refuse non-fini/mix-dim (M4) ; rename chat migre les locks avec fallback documenté (`collection-metadata.js:444-477`) ; purge partielle loggée sans throw parasite (`collection-loader.js:291-345`).
- **Migrations renommage** : copie-avant-suppression, non-écrasement, idempotence + `saveSettings` immédiat après chaque étape (`index.js:535-648`) ; clé Qdrant legacy conservée en copie builtin (`index.js:656-665`).
- **Transport/sécurité** : `redirect:'error'` anti-fuite api-key, fallback Tauri http sans redirection (`builtin-qdrant.js:146-162,230-234`), header validation, clés jamais logguées (`qdrant.js:243-245`) ; padding probe Similharity avec génération anti-course (`similharity-plugin.js:112-157`).
- **Change numbers Qdrant** regénérés depuis le maximum persisté après restart (`builtin-qdrant.js:1346-1359`), journal vectorless séparé — pas de réutilisation de numéros en mono-page.
