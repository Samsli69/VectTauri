# Audit 10 — Choix algorithmiques profonds (VectTauri)

> Transcription par le coordinateur du résumé intégral de l'agent explore n°10 (lecture seule de son côté, fichier créé par le parent). Racine abrégée R = /home/sam/Documents/VectTauri/.

## 1. Schéma d'ensemble — trois voies A1/A2/A3 + rerank EventBase

Routage : R/src/features/vector-backend/vector-api.js:756-759 (`hybridSideOf`), :828-865.

| Voie | Déclencheur | Univers candidats | Fusion | Score transmis au rerank |
|---|---|---|---|---|
| A1 Standard+BM25 | backend sans `supportsHybridSearch`, ou `keyword_scoring_method='bm25'` | dense ANN seul, sur-échantillonné | somme pondérée 0,5·cos + 0,5·BM25/max (codée en dur) | `vectorScore` = cosinus d'origine |
| A2 Standard+Hybrid client | `keyword_scoring_method='hybrid'` (R/src/index.js:204) | dense ANN seul, sur-échantillonné ×3 | RRF k=60 ou pondéré min-max | score synthétique re-trié |
| A3 Qdrant natif | `supportsHybridSearch()` + `hybrid_native_prefer!==false` (R/src/index.js:253) | dense et sparse sur toute la collection, prefetch ×4/jambe | RRF serveur k=2 (shim builtin) | cosinus (plugin) ou formule (rerank natif ≥1.13) |

Point souvent manqué : pour EventBase, `keyword_scoring_method` global est forcé à `'bm25'` par défaut (R/src/features/eventbase/eventbase-search.js:26-32). Donc sur Standard, EventBase tourne en A1, pas A2, sauf réglage caché absent des défauts de R/src/index.js. Le rerank EventBase s'applique ensuite dans les trois voies, avec des sémantiques de score différentes selon la voie — source majeure d'incomparabilité A1/A2/A3.

Pipeline EventBase complet (R/src/features/eventbase/eventbase-retrieval.js:7-17,641-925) : double requête (dernier message + contexte complet, découpés en pièces) → fusion par identité (max score) → filtre importance → rerank pondéré → dédup quasi-doublons → filtre contexte récent → dédup Core Facts → variété par type → top-K (défaut 10, R/src/index.js:343).

## 2. Tokenisation (ingest vs requête : deux implémentations qui divergent)

### 2.1 Ingest — `tokenize()` (R/src/features/keyword-search/bm25-scorer.js:339-386)
1. Extraction spans segmentés via `CJK_SPAN_RE` (Han/Kana/Hangul/thaï/lao/myanmar/khmer, R/src/features/keyword-search/script-segmentation.js:18-24) ;
2. Latin : `toLowerCase()` → `[^\p{L}\p{M}\p{N}_\s]` remplacé par espace (script-segmentation.js:45, accents préservés) → split → `length ≥ 2` ;
3. Concaténation CJK (exemptés du filtre longueur) ;
4. Stop-words selon locales du mode tokenizer de la collection (`stopLocalesForMode`, R/src/features/keyword-search/language-modes.js:19-26,38) ;
5. Porter stemmer maison si `len>3` et non-numérique (bm25-scorer.js:376-382) : simplifié (étapes 1a/1b/2/3 + `e` final approximatif, pas d'étape 5, mesure `vcCount` estimée :306-317), cache 10 000 entrées, éviction FIFO présentée comme LRU (:320-324). Appliqué à toute langue latine : règles anglaises (`[aeiou]` seulement) = bruit sur français/espagnol/allemand ;
6. Dédup par défaut (`[...new Set]`, :385) — sauf encodeur sparse (`dedupe:false`).

### 2.2 CJK — trois segmenters + replis
- Intl.Segmenter (défaut) : segmenter caché par locale (script-segmentation.js:48-84). « run-merging » (bm25-scorer.js:777-809) : segments d'1 caractère consécutifs fusionnés en un token (préserve noms propres inconnus), un caractère seul en fin de span après des mots connus est jeté (ex. 村 de 漁港村).
- Fallback bigrammes chevauchants si pas de Segmenter (:821-828) : 聚餐问候 → [聚餐, 餐问, 问候].
- Jieba simplifié : chargé depuis un CDN (https://cdn.jsdelivr.net/gh/cxumol/jieba-wasm-html@gh-pages/..., :36,72-100), spans kana exclus (:897-903). Échec → repli silencieux Intl.
- Jieba TW vendorisé (R/src/vendor/jieba/ : wasm 3,8 Mo + dict.txt 4,0 Mo), chargement paresseux 5 étapes, timeout dict 30 s (bm25-scorer.js:43-45,107-192).
- TinySegmenter vendorisé (R/src/vendor/tiny-segmenter-0.2.0.js, en-tête « 0.1 », CRF en dur), routé sur spans kana en mode `tiny_segmenter` (:914-921).

Verrouillage : mode tokenizer figé dans la collection Qdrant à la première écriture (sentinelle lue par R/src/features/vector-backend/tokenizer-lock.js:75-96) ; changement = revectorisation. Mais ce verrou ne vaut que pour A3 : en A1/A2, `tokenize()` utilise l'état global `cjkTokenizerMode` (R/src/index.js:674-690), sans contrôle par collection.

### 2.3 Requête A1/A2 — `extractQueryKeywords()` (R/src/features/keyword-search/query-keyword-extractor.js:27-121) ⚠️ divergence majeure
- Que les locales stop-words du mode (:28) ; segmentation CJK toujours Intl.Segmenter (:39-54), jamais Jieba/Tiny. En mode jieba/tiny, tokens requête A1/A2 ≠ tokens indexés (ingest via `tokenize()`), alors qu'en A3 la requête sparse repasse par `tokenize()` (R/src/features/vector-backend/sparse-vector-encoder.js:52-58).
- Latin via `LATIN_TOKEN_RE = /[\p{L}\p{M}][\p{L}\p{M}\d'_-]{2,}/gu` (script-segmentation.js:36) : min 3 caractères, apostrophe/tiret/underscore conservés dans le token, alors que `tokenize()` découpe (`l'épée` → requête `l'épée` vs index `épée`, `l` jeté). Nombres purs exclus de la requête, conservés à l'index.
- Budget mots-clés fréquentiel : niveaux 30/50/70 (:10-14, défaut `balance`=50, R/src/index.js:221) ; budget « ancre » CJK = 15 sur 240 premiers caractères, reste au contexte, +10 latin si CJK sature (:80-111) ; fréquence d'ancre latine recountée dans le total (:103-106, boost implicite ×2 non documenté).
- CJK : seuls segments ≥2 caractères comptent (:44) — nom CJK d'1 caractère perdu en requête, conservé à l'index.

Limite théorique : BM25 suppose même espace de tokens des deux côtés ; ici trois espaces coexistent (index `tokenize`, requête A1/A2 `extractQueryKeywords`, requête A3 `tokenize`). Toute mesure de qualité BM25 est confondue par le tokenizer.

## 3. BM25 client (A1/A2) — formule exacte

« BM25+ » dans R/src/features/keyword-search/bm25-scorer.js :
- `k1=1.5`, `b=0.75`, `delta=0.5` (:30-32 ; réglables R/src/index.js:207-208, mais lus via `settings.bm25_k1 || 1.5` dans vector-api.js:949 → k1=0 impossible). `sublinearTf=true`, `coverageBonus=true` par défaut (:464-465).
- TF : `tf' = ln(1+tf_brut)` (:581). Mais `indexDocuments` tokenise avec `dedupe=true` par défaut (:520) ⇒ tf_brut vaut 1 pour presque tout terme en A1 ; saturation k1 inopérante. Seul le `fieldBoosting` A2 réinjecte des répétitions (titre ×4, tags ×4, :502-517, dans le TF mais pas dans la longueur du document :522-528).
- IDF (:430-438) : `idf(t) = max(0, ln((N−df+0,5)/(df+0,5))) + 0,5`. Pas le BM25+ canonique (où δ s'ajoute au terme TF) : δ=0,5 devient un plancher d'IDF — tout terme présent dans >50 % du corpus a le même IDF 0,5, discrimination entre termes fréquents écrasée.
- Score (:586-599) : `Σ_t idf(t)·tf'(t)(k1+1)/(tf'(t)+k1·(1−b+b·dl/avgdl))`, × `(1 + 0,1·matched/|Q|)` (coverage bonus proportionnel, pas binaire comme le commentaire le prétend).
- Normalisation A1 (`applyBM25Scoring`, :716-727) : `normBM25 = bm25 / max_du_batch`, puis `combiné = 0,5·vecteur + 0,5·normBM25` (poids codés en dur vector-api.js:951-952). Normalisation par max du batch : sensible au candidat extrême, non comparable entre requêtes. Score vecteur supposé [0,1] sans re-normalisation (:723-724) — faux si cosinus négatif ou scores synthétiques.

### IDF corpus complet (R/src/features/vector-backend/corpus-stats.js)
Défaut ON (R/src/index.js:218). Premier usage par session : fetch jusqu'à 10 000 chunks, tokenisation dédoublonnée → df, N, avgLen (:58,193,227-268), tranches 250 chunks/40 ms (:67-68). Coût documenté : ~674 ms pour 1 394 chunks (R/src/index.js:214-215). Limites :
- silencieusement `null` sans plugin → repli IDF local sur ~100 candidats ANN, où les termes rares du cluster paraissent communs (hybrid-search.js:203-217, vector-api.js:934-946) ;
- `N = items.length` inclut chunks vides sautés, `avgLen` divisée par ce N ⇒ longueur moyenne sous-estimée (corpus-stats.js:264-268) ;
- rebuild complet à chaque invalidation (lazy), jamais incrémental.

### Champs mélangés
Le « document » BM25 EventBase = texte d'embedding entier (R/src/features/eventbase/eventbase-schema.js:310-322 : `[type] résumé`, TIME, CAUSE, RESULT, CHARS, LOCS, ITEMS, KEYS, THREADS), auquel A2 ajoute titre (`entryName`) et tags (`keywords`) en ×4 (hybrid-search.js:184-191). Concepts fusionnés dans `keywords` avec dédup insensible à la casse (eventbase-schema.js:260-272), et en A3 mots-clés rajoutés une seconde fois en suffixe `[KEYWORDS: …]` (§4). Résultat : un nom de personnage compte via résumé + ligne CHARS + ligne KEYS + tags ×4 (A2) — BM25F non modélisé, pondération de champ effective = artefact du nombre de lignes. `dl` mélange résumé libre et listes structurées.

## 4. Encodeur sparse Qdrant (A3)

R/src/features/vector-backend/sparse-vector-encoder.js:29-99 :
- `hashToken` = FNV-1a 32-bit déterministe (:29-36) ; `encodeSparseVector` = `tokenize(dedupe:false)` → TF brut par hash, collisions fusionnées par sommation (:58-79) ;
- `encodeSparseQuery` = fonction identique (:97-99) : répétitions en requête pèsent plus (commentaire :85-91), aucun pré-poids IDF ni pondération de champ ;
- collection créée avec `text_sparse: {modifier:'idf'}` (R/src/features/vector-backend/builtin-qdrant.js:487) : Qdrant calcule l'IDF corpus serveur et applique sa propre saturation — k1/b utilisateur ignorés en A3 ;
- texte sparse = texte d'embedding + suffixe ` [KEYWORDS: …]` (R/src/features/vector-backend/stored-chunk.js:40-44, appliqué qdrant.js:389-405). En A3 les mots-clés comptent ~2× (ligne KEYS + suffixe), alias d'entités non indexés ;
- affirmation du code « collisions négligeables à ~50k tokens » (sparse-vector-encoder.js:12-13) : paradoxe des anniversaires ⇒ ~0,29 collision attendue à 50k (≈25 % de chances d'au moins une), 0,003 à 5k. Négligeable en pratique pour BM25 (une collision = bruit TF), mais l'argument statistique du commentaire est faux à 50k.

Portée réelle A3 : seul chemin où BM25 voit toute la collection (les deux autres sont bornés à l'univers ANN). C'est l'avantage théorique majeur d'A3, indépendant de tout réglage.

## 5. Fusion RRF / pondérée et caps d'overfetch

### RRF client A2 (R/src/features/vector-backend/hybrid-search.js:295-391)
`raw(d) = Σ_i 1/(k + rang_i(d))`, k=60 par défaut (:60, R/src/index.js:252). Mais l'ordre final n'est pas le RRF pur : entrées re-triées par un score d'affichage reconstruit (:340-388) :
- `textNorm = bm25/(bm25+3)` (saturation, constante 3,0 codée :346) ;
- double signal : `(0,55·cos + 0,45·textNorm)·(1+0,08·min(cos,textNorm))·(0,95+0,05·facteurRang)` (:365-370) — bonus ≤ +8 % ;
- vecteur seul : `0,55·cos·(0,9+0,1·f)` ; texte seul : `0,6·textNorm·(0,9+0,1·f)` ; sinon `0,25·f` (:371-380), seuils arbitraires `>0,01` (:362-363).

La liste « texte » contient tous les candidats ANN triés par BM25, y compris score 0 (`performBM25Search`, :482-515) : RRF ne peut rien rappeler au-delà de l'ANN — l'accord inter-listes y est artificiel.

### Pondéré (:405-472)
Normalisation min-max par batch de chaque liste, `α·v+β·t` (défauts 0,5/0,5, R/src/index.js:250-251). Min-max = maximalement sensible aux extrêmes ; si un seul candidat, tout devient 0 ou 1 selon repli `range||1`.

### RRF Qdrant A3
Le shim builtin envoie `{fusion:'rrf'}` sans k (builtin-qdrant.js:118-120) ⇒ défaut Qdrant k=2, alors que la voie plugin externe reçoit `rrfK` (défaut 60 côté client, qdrant.js:938-939,1006). k=2 rend le rang 1 dominant (1/3 vs 1/4) ; k=60 égalise (1/61 vs 1/70 à rang 10 : ratio 0,87) et récompense le consensus. Les deux déploiemments Tauri (builtin) et plugin ne fusionnent donc pas de la même façon, et aucun n'est calibré par A/B dans le repo (constaté aussi RAPPORT-AUDIT.md:163).

Astuce plugin A3 : score RRF sans magnitude, `hybridQuery` refait un lookup dense parallèle et remplace `score` par le cosinus en gardant l'ordre RRF (qdrant.js:986-1065). Conséquence : un hit sparse-only hors fenêtre dense reçoit cos=0 et est éliminé par tout seuil >0 (:982-985, délibéré mais en tension avec l'objet du sparse).

### Caps / overfetch (récapitulatif chiffré)
| Mécanisme | Formule | Référence |
|---|---|---|
| A1 sur-échantillonnage | `min(100, max(10, 2·topK))` | bm25-scorer.js:754-756 |
| A2 candidats | `min(3·topK, 100)` | hybrid-search.js:150 |
| EventBase par (collection × texte × pièce) | `2 × eventbase_retrieval_top_k` (défaut 20) | eventbase-retrieval.js:642 |
| Qdrant prefetch / jambe | `4 × topK` ; rerank interne `max(topK, prefetch/2)` | qdrant.js:972, builtin-qdrant.js:1053,1102 |
| Corpus-stats | 10 000 chunks fetch | corpus-stats.js:58 |
| Pièces de recherche | cap 4 / texte | eventbase-retrieval.js:330-362 |

Avec topK=10 : A1 voit ≤100 candidats uniquement si le 101ᵉ dense est lexicalement pertinent — jamais. Le plafond 100 est un plafond de rappel lexical en Standard, pas un réglage de qualité.

Cosinus côté builtin Standard : scan exact O(N·Image) `dot/(‖a‖‖b‖)` (builtin-similharity.js:473-485,531-543) ; si l'hôte ne renvoie pas de score, score synthétique linéaire par rang `1 − (i/n)·0,5` (:574-577) qui pollue `vectorScore` en aval (A1 le suppose [0,1] réel).

## 6. Rerank pondéré EventBase, récence, ancrage, variété

### Formule JS (R/src/features/eventbase/eventbase-retrieval.js:39-44,90-99,860-875)
`final = w_cos·cos + w_imp·(importance/10) + w_per·[should_persist] + w_rec·récence + anchorBoost`
Poids défaut 0,55 / 0,20 / 0,15 / 0,10 (R/src/index.js:382-385), renormalisés à somme 1 (:90-99). Cosinus lu via `eventSimilarityOf` (préfère `vectorScore`, évite scores fusionnés/formule : eventbase-search.js:41-44) — bon point.
⚠️ Incohérence interne : si Standard sans plugin, poids cosinus forcé à 0 pour paramètres natifs (:671-687) mais recalculé sans ce forçage pour le chemin JS (:824-831, `rawWeights` relit settings bruts). JS et natif divergent précisément dans le cas dégradé.

### Décroissance temporelle
`récence = 0,5^(âge/demiVie)`, `âge = chatLength − source_window_end`, `demiVie = max(40, 0,2·chatLength)` (:74-83). Propriété : demi-vie croît avec le chat (400 msgs dans un chat de 2000) — un événement « fondateur » garde 0,5 de récence à 400 messages de distance. Âge négatif (archives cross-chat) clampé à 0 ⇒ récence 1. Terme de classement, jamais suppression — choix sain.

### Importance LLM non calibrée
Entier 1–10 imposé par schéma (eventbase-schema.js:235-246, défaut 5 si absent/non-numérique), filtré à l'écriture (≥3 par défaut, R/src/index.js:341 ; eventbase-workflow.js:698-699) et à la lecture (≥1, R/src/index.js:344). Aucune calibration : même événement peut valoir 7 ou 8 selon modèle/température, et `importance/10` linéaire suppose une échelle cardinale que le LLM ne fournit pas. Corrélation probable avec `should_persist` (même LLM, même appel) ⇒ double comptage partiel des poids 0,20+0,15.

### Anchor boost (:105-120,838-875)
+0,20 par défaut (clampé [0 ; 0,5], R/src/index.js:387-392, justification « grille 4 runs » non archivée), plat et additif après renormalisation (peut dépasser 1 et dominer importance+récence réunies 0,30) si un keyword (len≥2) est sous-chaîne du dernier message utilisateur en minuscules. Faux positifs : keyword court inclus dans un autre mot (« or » ⊂ « sword ») ; fréquence/longueur ignorées. Utile en CJK (pas de frontières de mots), dangereux en latin court.

### Rerank natif Qdrant (builtin-qdrant.js:1067-1141)
`formula.sum = [w_cos·(rrfScoreScale·$score), w_imp·importance/10, w_per·[persist], w_rec·exp_decay(source_window_end→chatLength, scale=demiVie, midpoint=0,5)]` (:1104-1112), filtres serveur `importance≥min` et `source_window_end < seuil` (:1091-1096). Problème d'échelle central : `$score` est le score RRF (k=2 ⇒ max ≈0,67 si double rang 1, typiquement 0,3–0,5), multiplié par `rrfScoreScale=1` jamais réglé (:1083, absent de `rerankParams` eventbase-retrieval.js:691-698). Le terme « cosinus » natif vaut donc au plus ~0,18 effectif contre 0,55 en JS : les poids affichés ne signifient pas la même chose en natif et en JS, et le mode comparaison (overlap + Spearman, :524-579) mesure précisément cet écart sans le corriger. Champ `importance` absent : pas de défaut 5 côté formule (contrairement au JS). `exp_decay` symétrique autour de la cible là où le JS clampe les âges négatifs.

### Déduplication et diversité (:56-65,425-511,879-925)
1. Identité : même `event_id`/`_hash` ⇒ garde max score (:295-305) ;
2. Quasi-doublons gloutonnes par score décroissant : même `event_type` et Jaccard personnages (minuscules, sans trim ni fold) ≥0,6 et `|Δwindow_end| < gap` (défaut 10, 0–200) ; échappatoire si les deux scores (non-formule) ≥0,75 (:462-479). Ni résumé, ni lieux/items comparés ; alias non résolus faussent le Jaccard ;
3. Profondeur de contexte (défaut 0 = désactivé) : retire `window_end ≥ chatLength−depth` (:495-511) ;
4. Variété par type (R/src/features/eventbase/event-variety-core.js:35-57) : sélection gloutonne, score ajusté `s − |s|·(1−(1−force)^repeatsType)`, force défaut 0,15 (max 0,5). Diversification par étiquette, pas MMR sémantique : deux combats très différents ne se pénalisent pas au-delà du type, deux quasi-identiques de types différents ne sont pas pénalisés.

## 7. Budgets, découpage d'embedding et pièces de requête

### Budget temps/tokens (R/src/shared/retrieval-budget.js)
Résolution unique clampée (:67-71) : base 15 s [3 s ; 120 s] (constants.js:57-67), planner Agent 30 s + requête 10 s (constants.js:76-79), extra = planner+requête (Agent) ou 3×planner+requête (StoryArc), uniquement si Qdrant (retrieval-budget.js:183-188) ; total EventBase = base+extra (:197-199). Exécution par `TimedRun` : dépassement ⇒ tour sans mémoire, requêtes annulées (constants.js:43-55). Aucun budget de tokens injectés pour EventBase (topK fixe) ; seul Summarizer a un plafond caractères (10 000, R/src/index.js:327). LoreBase ajoute +30 s hors de ce module (commentaire :76-77).

### Chunking d'ingestion = l'événement, pas le token
Fenêtre LLM de 2 messages, overlap 0 par défaut (R/src/index.js:295-296), max 3 événements/fenêtre (:342) triés par importance et tronqués à l'extraction (eventbase-extractor.js:501-506) : plafond de rappel amont fixé avant tout embedding. Chaque événement = 1 vecteur dense + 1 sparse sur `buildEmbedText` entier (pas de sous-chunking, pas d'en-tête de contexte type arc/scène) ; `sub_tags`, importance, persist, event_id ne sont pas dans le texte (eventbase-schema.js:310-322,328-362, `parseEmbedText` perd importance/persist en Standard natif). Deux événements « bagarre de taverne » à 800 messages d'écart ont des textes quasi identiques — seul `source_window_end` les distingue, et il n'est pas dans le vecteur.

### Pièces de requête (R/src/features/embedding/search-pieces-core.js:22-68)
Taille par provider : transformers 4000, ollama 2000, llamacpp/kobold 500, autres 6000 (providers.js:38,49,59,72,81,90,104). Estimateur `searchTokens = max(1·car. CJK + 1,3·mot latin + 1·lettre autre, nonEspaces/4)`. Découpe lignes→phrases→espaces→runs, jamais d'overlap. Puis cap 4 pièces/texte avec échantillonnage régulier début/fin (eventbase-retrieval.js:330-362) : le milieu d'un long message est systématiquement abandonné en dense comme en sparse (chaque pièce cherchée séparément ; l'ancre ne voit que le dernier message). Le cap s'applique par texte puis union (jusqu'à 8 pièces effectives, :723).

## 8. Compaction / dédup à l'écriture

R/src/features/eventbase/eventbase-compaction-core.js:33-62 + eventbase-window-replacement-core.js:86-102 : à la relecture d'une fenêtre, les événements de même span (même premier/dernier message), partageant ≥1 hash de message et écrits avant la plus récente extraction (`created_at` numérique requis) sont remplacés ; les `story_links` pointant sur eux sont réécrits vers le premier événement conservé de la fenêtre (ou supprimés si aucun). Limites :
- ne traite que les relectures de fenêtre : aucune dédup sémantique entre fenêtres distinctes (même fait raconté deux soirs de suite reste en double, seul le dédup Jaccard §6 le masque à la lecture) ;
- fenêtre sans `created_at` (anciens événements) : laissée intacte (:13-16) ;
- transfert de lien aveugle au premier événement : la causalité du lien peut pointer vers le mauvais fait de la fenêtre ;
- aucune supersession de faits contradictoires, aucun `valid_to` — la compaction supprime des versions d'extraction, elle ne résout pas des états du monde.

## 9. Résolution d'entités (characters / locations / items / concepts)

- À l'ingestion, quasi rien : `normalizeStringList` = trim + dédup exacte (R/src/shared/string-list.js:11-16). `Aster`/`aster`/`Astèr` = trois personnages ; aucun pliage casse/accents/alias pour characters, locations, items, concepts, keywords (eventbase-schema.js:254-258). Exceptions : concepts→keywords dédup insensible à la casse (:264-272) ; `sub_tags` nom retrouvé insensiblement à la casse dans son tag puis réécrit sous la graphie du tag (:194-205, marques `title`/`faction` :61-64).
- Couche StoryArc (personnes uniquement) : `ENTITY_KINDS` ne contient que `people→characters`, excluant marques `title` (R/src/features/eventbase/story-arc-entity-core.js:26-28). Locations/items/concepts : aucune résolution d'entité dans le code actuel.
- Fusion manuelle {nom gardé: [autres noms]}, clés en `toLowerCase()` seul (:56,136-144) ; correspondance « mot entier » : latin par lookbehind/ahead `(?<![\p{Script=Latin}\p{M}])…(?![…])` (:52-55, accents préservés, `Zoë`≠`Zoe`, formes précomposée/décomposée distinctes), scripts sans espaces par frontières Intl.Segmenter (:62-77,108-112), coréen par liste de particules (:87-96,113-117). `buildEntityNameWriter` réécrit au plus long (:207-218) à la lecture uniquement — vecteurs stockés gardent l'ancien nom ; `entitySearchText` compense côté requête StoryArc en ajoutant alias dont part d'événements ≥10 % (:254-266), absent du chemin EventBase principal et de l'index sparse.
- Entity-Lore : même `isSameName` trim+minuscules (R/src/features/entity-lore/entity-lore-core.js:108), plus `bareTitle` qui retire préfixes `[tag]` et notes entre parenthèses (:118). Aucun `normalize('NFD')` / pliage diacritique nulle part dans R/src/features/keyword-search, eventbase, vector-backend (vérifié par grep) : noms accentués en requête sans accent ne matchent ni BM25, ni l'entité, ni le dédup Jaccard.

## 10. Limites synthétiques par algorithme

| Algorithme | Limite principale |
|---|---|
| Tokenisation requête A1/A2 | Espace tokens requête ≠ index (segmenter, apostrophes, chiffres, CJK 1 car.) ⇒ BM25 dégradé silencieusement, surtout FR/CJK jieba/tiny |
| Porter maison | Règles anglaises appliquées aux autres langues latines ; mesure approximée |
| BM25 client | tf≈1 (dédup) ⇒ k1 inopérant ; δ en plancher IDF écrase termes fréquents ; max-normalisation instable ; champs mélangés sans BM25F ; rappel borné ANN |
| IDF corpus | Rebuild complet O(N·tokens) par session/invalidation ; null sans plugin ⇒ IDF local trompeur ; N inclut vides |
| Sparse FNV | Collisions fusionnées (bruit TF) ; TF brut sans saturation côté client (déléguée à Qdrant) ; double comptage keywords |
| RRF client | Re-tri par score synthétique ≠ RRF pur ; listes non indépendantes (même univers ANN) ; constantes 0,55/0,45/3,0/0,08 non calibrées |
| RRF Qdrant k=2 vs 60 | Deux sémantiques selon déploiement (builtin/plugin) ; `$score` RRF injecté dans formule avec poids « cosinus » ⇒ échelle fausse en natif |
| Rerank pondéré | Importance LLM cardinale supposée ; persist/importance corrélés ; cosinus de textes courts bruité (événements ~30-80 tokens) ; poids jamais ablatés |
| Récence | Demi-vie proportionnelle au chat ⇒ « récent » relatif, non absolu ; archives cross-chat faussent l'âge |
| Anchor boost | Sous-chaîne plate, seuils arbitraires, peut dominer score normalisé |
| Déduplication | Jaccard personnages seuls (pas de texte), alias non résolus, échappatoire 0,75 magique |
| Variété | Diversité par type, pas sémantique (pas de MMR) |
| Compaction | Uniquement relectures de fenêtre ; pas de supersession ni dédup sémantique inter-fenêtres |
| Entités | Personnes seulement (StoryArc), casse seule, pas d'accents, pas d'indexation d'alias, locations/items/concepts non résolus |
| Chunking | Événement entier en 1 vecteur sans contexte ; cap 3 év./fenêtre à l'ingest ; milieu des longues requêtes abandonné (cap 4 pièces) |
| Budgets | Temps seulement ; aucun budget de tokens injectés ni d'adaptation au coût par candidat |

## 11. Ce que prouvent vraiment les tests existants

| Test | Prouve | Ne prouve pas |
|---|---|---|
| tests/bm25-scorer.test.js (555 l.) | Stemmer EN, split/minLength/stopwords/dédup, ordre trivial, fieldBoosting 2 docs, IDF rare>commun 3 docs, 1 phrase CJK >2 tokens (:548-555) | Optimalité k1/b/δ (aucune référence chiffrée), magnitude coverage bonus (seulement `≥` :304-317), corpusStats (absent), alignement requête/index, jieba/tiny WASM réels |
| tests/bm25-overfetch-amount.test.js | Arithmétique `min(100,max(10,2k))` | Que 2× suffit au rappel (aucune mesure) |
| tests/sparse-vector-encoder.test.js | Déterminisme FNV, unicité indices, TF accumulé, collisions <0,5 % sur 5k tokens synthétiques (:121-140) | Collisions vocabulaire réel RP/CJK, impact qualité, équivalence ingest/requête par mode |
| tests/hybrid-search.test.js (1052 l.) | Propriétés structurelles RRF/pondéré (fusion, présence, cap 1, k modifie brut) | Aucune pertinence : listes fabriquées 1-3 éléments ; dual signal seulement `>` sur scores fabriqués (:286-306) ; k=60 constante assertée (:75-79) |
| tests/corpus-stats*.test.js | Équivalence tranches vs passe unique, cache/single-flight/invalidation | Qualité IDF (nombres = implémentation, pas référence annotée) |
| tests/retrieval-budget.test.js | Clamps, défauts, additions Agent/StoryArc, garde planner<budget | Que 15 s/30 s sont bons budgets réels |
| tests/eventbase-retrieval.test.js (729 l.) | Orchestration : embedding unique partagé, fin sur échec propre, fusion identité, filtre importance, seuil similarité, cap pièces, variété (:713-729) | Qualité classement (scores fabriqués 0,9−0,01i :125-139) ; aucun test unitaire direct isDuplicateEvent/récence ; rerank natif en forme de requête (tests/builtin-qdrant.test.js:760), pas équivalence |
| tests/eventbase-compaction-core.test.js | Remplacement fenêtre et transfert liens sur cas fabriqués | Doublons inter-fenêtres, liens mal transférés, created_at absent réel |
| tests/story-arc-entity-core.test.js | Frontières latin accentué/CJK/coréen, plus long nom gagne, partage ≥10 % entitySearchText | Résolution automatique (merge manuel), alias accents/casse mixte, locations/items |
| tests/search-pieces*.test.js, language-modes.test.js, standard-retrieval.test.js | Estimateur tokens, découpe sans perte, locales stop-words, routage | Fidélité estimateur aux vrais tokenizers ; segmentation jieba/tiny bout en bout |

Constat transverse : aucun jeu de requêtes étiquetées ni métrique rappel/précision (tests/fixtures/ ne contient que captured-reply.txt et lorebase-trial-prompts.json, non utilisés pour ranking). Tous les tests sont structurels/déterministes. Seul instrument de mesure : mode comparaison JS-vs-natif (overlap@20 + Spearman ρ, eventbase-retrieval.js:524-579) — mesure un écart entre deux implémentations, pas une pertinence.

## 12. Alternatives classées par gain/effort

Prérequis commun : banc étiqueté — 30–50 requêtes réelles par chat avec événements pertinents jugés 0/1/2, métriques Recall@10, nDCG@10, MRR ; réutiliser `makeEvent` (tests/eventbase-retrieval.test.js:125), corpus synthétiques bm25-scorer/corpus-stats, brancher variantes derrière settings existants. Complexité évaluation O(requêtes × variantes × candidats) trivial (<1 s JS pour 50×6×100).

| # | Alternative | Effort | Complexité | Gain attendu | Test |
|---|---|---|---|---|---|
| 1 | Unifier tokenisation requête sur `tokenize()` pour A1/A2 (sélection fréquentielle après tokenisation canonique, respect mode jieba/tiny, apostrophes/chiffres alignés) | S (1-2 j) | O(\|Q\|) identique | Élevé : supprime mismatch silencieux CJK-Jieba/tiny et FR | Banc + égalité tokens requête/index par mode/langue |
| 2 | Corriger échelle rerank natif : soit `rrfScoreScale≈3` (normaliser $score RRF k=2 vers [0,1] : max théorique 2/3), soit lookup cosinus parallèle comme plugin (qdrant.js:986-1053), formule sur cosinus | S-M | +1 requête dense ou constante | Élevé : poids natif=JS comparables, seuils stables | Mode comparaison : Spearman natif/JS >0,95 sur corpus fixe |
| 3 | A/B RRF k ∈ {2,10,60} × voies A1/A2/A3 à prefetch fixe, publier Recall/nDCG | S (après banc) | O(1) variante | Élevé : tranche divergence k=2/k=60 et bonus double signal | Banc étiqueté ; `hybrid_rrf_k` + shim |
| 4 | IDF standard `ln(1+(N−df+0,5)/(df+0,5))` au lieu de `max(0,ln)+0,5` ; corpus-IDF incrémental (df à l'insert O(termes uniques/doc)) au lieu de rebuild | XS / M | O(1) / O(u) par doc | Moyen : discrimination termes fréquents restaurée ; supprime 674 ms/session | Test IDF monotone + banc ; temps build corpus-stats |
| 5 | BM25F léger : TF/longueurs par champ (résumé, entités, keywords) poids champ réglables, suppression double comptage suffixe+tags A2/A3 | M | O(tokens) identique, mémoire × champs | Moyen-élevé requêtes nom/propriété | Banc stratifié type requête |
| 6 | Ablation poids rerank (cos/importance/persist/récence/anchor/variété) leave-one-out sur banc ; importance en quantile de batch plutôt que /10 brut | S (après banc) | O(variantes) | Moyen-élevé : détecte poids morts/doublons (persist≅importance) | Banc + grille 4 poids ± anchor |
| 7 | MMR sémantique en complément variété par type : glouton `λ·score − (1−λ)·maxSimAuxSélectionnés`, similarité TF-IDF events (vecteurs denses indisponibles Standard client) | M | O(K·C·\|tokens creux\|), K=10,C≈100 négligeable | Moyen : diversité réelle quand dédup Jaccard laisse passer quasi-doublons casts différents | Banc paires quasi-doublonnes plantées ; nDCG + taux doublons top10 |
| 8 | Indexation lexicale alias : alias canoniques ajoutés au sparse seul à l'insert (pas de re-embed dense), rafraîchi au merge StoryArc | M | O(N·alias) écriture, re-upsert sparse ciblé | Moyen : requêtes surnom/titre A3+A2 sans attendre StoryArc | Banc requêtes-alias ; base story-arc-entity-core |
| 9 | Pliage diacritique en double token (`zoë→zoe` ajouté, originale conservée) dans `tokenize()` ingest+requête | S | +~10-30 % nnz sparse | Moyen FR/ES/DE ; nul EN/CJK | Golden tokens FR accentués ; banc noms accentués |
| 10 | Cap pièces adaptatif : budget pièces selon temps restant TimedRun, requête sparse sur texte entier en A3 (pas par pièce) | M | O(pièces) requêtes | Moyen longs messages RP (milieu aveugle actuel) | Banc longs messages fait saillant en milieu |
| 11 | Dédup sémantique à l'écriture bornée par fenêtre/entité (cos≥0,92 + même entité + proximité temporelle ⇒ lien `supersedes` plutôt que suppression) | M-L | O(bucket²·d) borné, pas O(N²) global | Moyen : réduit inflation index ; risque fausse fusion à mesurer | Corpus doublons inter-fenêtres planté ; précision/rappel fusion |
| 12 | Encodeur sparse appris (bge-m3 dense+sparse) ou BM25F serveur Qdrant | XL | migration modèle + ré-embedding complet | Incertain à cette échelle (<10k events) ; supprime FNV/tokenizer maison | Latence mesurée WebView cible d'abord (aucun chiffre fiable dans repo) |

Explicitement non recommandés en tête : cross-encoder par défaut (0,5–5 s/100 candidats CPU, gain non répliqué), décroissance comme suppression, GraphRAG/PPR côté client — aucun sans banc étiqueté préalable.

## 13. Conclusion — priorités

1. P0 (bugs de sémantique, pas tuning) : divergence tokenisation requête A1/A2 (§2.3) ; échelle `$score` rerank natif (§6) ; divergence poids cosinus JS/natif en Standard sans plugin (§6) ; RRF k=2 builtin vs k=60 plugin (§5).
2. P1 (mesure avant réglage) : banc étiqueté 30–50 requêtes + A/B k/poids/anchor sur A1/A2/A3 — l'absence de ce banc rend tous les réglages actuels (0,55/0,20/0,15/0,10 ; bonus 8 % ; demi-vie 20 %) non falsifiables.
3. P2 (qualité) : BM25F/champs, IDF standard + incrémental, alias au sparse, pliage diacritique, MMR, cap pièces adaptatif.

Système structurellement sain (trois voies explicites, rerank traçable avec mode comparaison, budgets temps qui dégradent proprement, tokenizer verrouillé en A3) mais algorithmiquement non calibré : chaque constante mesurable (k1, b, δ, k RRF, poids rerank, anchor, demi-vie, seuils 0,6/0,75/0,01) est soit héritée, soit codée en dur, soit justifiée par une grille non archivée — et aucun test ne mesure une pertinence.
