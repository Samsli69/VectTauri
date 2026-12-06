# VectTauri — rapport de travail (décembre 2026)

Ce document dit **ce que j'ai fait, pourquoi, et ce qui reste**. Il est écrit pour être lu de bout en bout, sans le code sous les yeux.

Trois chantiers, dans l'ordre : le **portage** des commits amont, le **brainstorm** d'améliorations (recherche externe), et l'**exécution** des réparations et optimisations qui en sont sorties.

---

## 1. Le portage : 8 commits amont repris, 6 écartés

### Contexte

`VectTauri` est un fork de l'extension SillyTavern **VectFox** (Kritblade), porté pour **TauriTavern** (le fork Tauri de SillyTavern). L'amont est un dépôt Git distinct, déjà accessible en remote `vectfox`.

État de départ : le fork était à parité fonctionnelle avec l'amont jusqu'au commit `c4e3cf74` (VectFox 4.0.0). L'amont avait.publishé 14 commits de plus.

### Ce qui a été repris (8 commits, 1 par 1)

| Amont | Sujet | Ce que ça change |
|---|---|---|
| `d6643406` | Toast jaune quand SillyTavern coupe le bloc mémoire | Détecte un bloc mémoire ou récapitulatif absent du prompt envoyé |
| `6b73d492` | La toast donne le Context Size à setting | Réécrit le message : plus de contexte en tokens, arrondi |
| `cbccaaf1` | Le contrôle ne lit que les données envoyées | Ne réagit plus aux prompts d'une autre extension |
| `5a4ef43a` | Test : `toastr` via `globalThis` | Correctif de test |
| `7724e207` | La clé ne fuit plus dans les erreurs | Erreurs de profil, liste de modèles vLLM, URLs du Diagnostics |
| `681d93c5` | First setup : OpenRouter, Ollama, Jev | Profils d'embedding et de Jev documentés, modèle `jev-latest` |
| `68dadadd` | search.md : vecteurs denses et creus | La page explique les deux, et le tableau dit ce que chaque chemin cherche |
| `ef4f533f` | story-arc.md : le coût d'une réponse | Un tableau par forme de message |

Chaque commit porte le message de l'amont, plus la ligne `(cherry picked from commit <sha>)` — la convention du dépôt.

### Ce qui a été écarté (6 commits) et pourquoi

Les 6 commits restants ne touchent que le **README** et ses traductions : du texte marketing en anglais sur VectFox lui-même (« it works well from 300 to 5000+ messages », une faute de frappe, un coût de StoryArc). Or :

- le README de VectTauri est un **manuel français autonome**, réécrit ;
- le portage de 4.0.0 avait **déjà revert** ces mêmes passages dans les README JP/KR/ZH (ils sont restés à l'amont).

Les réécrire en français aurait été inventer un contenu que l'amont n'a pas.

### Vérification

Comparaison fichier par fichier : sur les 25 fichiers que l'amont touche, **20 sont repris**, 4 README + 1 page (`eventbase.md`, un espace final) sont écartés. Les 6 fichiers de code portés sont **identiques octet pour octet** à l'amont.

---

## 2. Le brainstorm : 7 voies de recherche

La question : « quelles améliorations pour cette extension — nouvelles features, performances — en regardant aussi les autres extensions et la littérature ? »

### Les sources consultées

- **Interne** : les limites que le fork déclare lui-même, les chemins chauds mesurés dans le code, la comparaison exhaustive avec l'amont (323 fichiers vs 306, 285 identiques).
- **Écosystème SillyTavern** : 14 extensions mémoire/vectorisation inventoriées (Vector Storage, VectHare, VectFox, SillyMemory, CharMemory, AutoMemory, STARmem, Memory Books, mvu-helper…), avec leurs modèles mémoire, leurs limites, leurs complaints (GitHub issues, Reddit, Discord public).
- **Littérature mémoire LLM** : MemoryBank, Generative Agents, A-MEM, H-MEM, MemOS, Mem0, Zep/Graphiti, MemGPT, ReMe, MUSE, MindMemOS, RAPTOR, HippoRAG, GraphRAG — avec les benchmarks (LoCoMo, LongMemEval, MemoryAgentBench, FactConsolidation) et leurs chiffres.
- **Long-contexte** : Lost in the Middle, Context Rot, NoLiC/NoLiMa/RULER, prompt caching (Anthropic, OpenAI), LLMLingua, RMM, AutoCompressor, Activation Beacon, context editing/compaction.
- **Perf vectorielle** : Qdrant 1.20 (quantification, HNSW `ef`, sparse + IDF, multivectors, rerankers), modèles d'embedding multilingues, WebGPU vs WASM.

### Le rapport complet

`/home/sam/Documents/vecttauri-research/reports/VectTauri features and performance.md` (21 leviers classés, chaque affirmation sourcée).
Les notes brutes : `/home/sam/Documents/vecttauri-research/research_notes/VectTauri features and performance/`.

### La conclusion de la recherche

Les trois plus gros gains **ne sont pas des fonctionnalités** :

1. Le fork a gagné la **parité** avec l'amont, et avec elle perdu sa raison d'être : il a hérité d'un excellent modèle de données mais aussi des hypothèses de déploiement d'un plugin serveur qu'il a supprimé à moitié.
2. Sur **Standard** (le chemin sans Qdrant), la recherche « sémantique » **ne classait rien** : les vecteurs n'étaient pas là où on les cherchait.
3. La perf est dominée par des **balayages de collection entière à chaque réponse**, pas par les 18–23 ms d'une requête Qdrant bien vectorisée.

---

## 3. Les réparations (phase 0)

Cinq défauts, dont quatre **propres au fork** et un hérité de l'amont.

### 3.1 Le classement cassé sur Standard — `de0d3630`

**Le symptôme** : sur Standard, la recherche renvoie les événements dans l'ordre d'insertion, et le boost BM25 ne tourne jamais.

**Pourquoi** : en amont, c'est le plugin Node qui répond à la requête *et* qui détient les vecteurs qu'il a écrits. Dans le fork, le shim répond mais ne détient que les **métadonnées** — les vecteurs sont chez l'hôte (redb). Le shim calculait quand même un cosine sur des vecteurs absents (tous à 0), et le caller envoyait un vecteur de requête au lieu du texte, ce qui désactivait au passage le boost BM25.

**Le correctif** :
- `handleInsert` embarque dans la WebView les items sans vecteur pour les sources client-side (comme le fait déjà le chemin Qdrant) ;
- `handleQuery` ne lance le cosine que si les enregistrements portent vraiment un vecteur, sinon il passe par la route native de l'hôte (qui embed et score dans le bon espace) ;
- `standard.js` envoie le `searchText` à chaque requête, et ne demande un vecteur que pour les sources dont il détient les vecteurs — ce qui **économise un appel d'embedding par recherche**.

**Corollaire** : `transformers` sur Standard ne cassait plus la recherche (rang 3 du rapport) — c'est le même morceau.

**Preuve** : 11 nouveaux tests (`tests/standard-retrieval.test.js`, 4 dans `tests/builtin-simiharit.test.js`) + les 3 tests existants qui encodaient l'ancien contrat, mis à jour.

### 3.2 Qdrant Cloud impossible — `7ff1d31b`

Le fork passait `apiKey: null` en espérant que le plugin serveur lise la clé — mais il n'y a pas de plugin : le shim répondait **403**. La clé était pourtant déjà dans le store de VectTauri (la boîte Qdrant de la page Core la copie) : il manquait simplement un slot pour la lire.

Le correctif : un slot `qdrant` dans `KEY_SLOTS`, une résolution via le store local d'abord, la clé transmise dans la config d'init, le log masqué (`apiKey: '[key stored]'`), et un message d'erreur qui nomme la boîte de la page Core au lieu de « host-side credential bridge ».

### 3.3 Les diagnostics qui mentaient — `e5471f22`, `d6a6e1df`

La page de diagnostic annonçait « Plugin not found », sondait `/backend/health/vectra` (que le shim ne sert pas → 404 → faux avertissement), et cinq chaînes disaient au utilisateur d'installer un plugin serveur. Tout dit maintenant « le transport n'a pas répondu », et plus rien n'offre d'installer quoi que ce soit (le bandeau du Database Browser compris).

### 3.4 La trace du cache de prompt — `9106eaf9`

Les compteurs de tokens étaient déjà collectés mais jamais montrés dans le chemin vivant. Le taux de cache du pick LoreBase est maintenant journalisé : c'est le mesureur du gain annoncé par la recherche.

### 3.5 Les tests qui encodaient l'ancien contrat — `8544a694`

Trois fichiers de tests affirmaient que la requête de Standard porte un vecteur pour toutes les sources. Ils suivent désormais le contrat, et couvrent les deux cas (source client-side / source portée par l'hôte).

---

## 4. Les optimisations (phase 1)

| Levier | Avant | Après | Preuve |
|---|---|---|---|
| **Bornes de la réponse** (`0f7c7aa9`) | 15 s + 15 s + 15 s + 15 s = **60 s** (160 s en StoryArc) | le **max** des trois (≈ 15 s) | 4 nouveaux tests d overlap |
| **Cache d'embeddings** (`eb8e65c6`) | 2 appels provider pour le même texte | **1** | 27 tests ; LRU de 256 entrées, single-flight |
| **Pièces de recherche** (`60595199`) | 6 pièces pour un message de 2 886 tokens | **4** (les 2 premières + les 2 dernières) | réglage sur la page Core |
| **Liens StoryArc** (`60595199`) | ~50 appels LLM pour 50 événements | **10** (lots de 5) | −80 % d'appels, ~31 % du coût par événement |
| **Record des fenêtres** (`4e50955b`) | 54,8 ms et **50 M** de copies pour 10 000 fenêtres | **0,5 ms**, 0 copie | 10 tests |
| **Passe IDF** (`4c97c804`) | bloque la page (10 000 chunks) | **tranches de 250 / 40 ms** avec un tour de boucle | 10 tests |
| **Database Browser** (`9043d433`) | 1 000 points lus à l'ouverture | **50** (une page), paginateur | 7 tests |
| **Le récapitulatif** (`ff9f35f2`) | 100 requêtes de scroll par réponse (collection de 10 000) | **1** (filtre serveur sur la fenêtre récente) | 6 tests ; le contenu et l'ordre sont assertés identiques |

S'y ajoutent, faits à la main : la clé du cache d'embeddings porte **l'endpoint** (deux serveurs ne partagent jamais un vecteur), le module lit les réglages **par la façade** (la règle du dépôt), et un changement de fournisseur vide le cache.

---

## 5. Ce qui reste, et pourquoi

La recherche avait classé 21 leviers. Voici l'état.

### Fait

- Rangs 1 à 5 (les corrections) ✓
- Rangs 7, 8, 10, 11, 12, 13 (perf) ✓
- Rang 14 (le cache de prompt du pick) : **mesuré**, pas réécrit — réordonner le prompt changerait les choix du modèle pour ~1 % de gain ; le taux de cache est maintenant visible.

### Reste à faire

| Rang | Levier | Pourquoi pas fait |
|---|---|---|
| 6 | Balayages de collection entière par réponse | En cours (une voie dédiée) |
| 9 | Payload complet à chaque requête | Nécessite de savoir quels champs chaque consommateur lit — à mesurer avant |
| 15 | RRF k=2 (Qdrant) vs k=60 (client) | Exige un A/B sur 30–50 requêtes étiquetées ; le fork a l'outillage, pas le jeu de test |
| 16 | Budget de tokens + plafond du bloc injecté | Le bloc n'a aucun plafond : jusqu'à 10 événements, sans limite de caractères. Correctif le mieux étayé de la littérature long-contexte |
| 17 | **Fallback verbatim** | « Qu'a-t-elle dit exactement ? » est le test de mémoire le plus courant, et EventBase jette la formulation. Demande une collection de messages bruts |
| 18 | **Supersession** des faits contredits | ≤ 6 % en multi-hop sur FactConsolidation pour tous les agents mémoire. Demande des champs (`valid_from`, `supersedes`) et une passe de fond |
| 19 | Édition/consolidation à la main | L'extraction est la première source d'erreur (52,9 %) ; seul l'utilisateur peut la réparer |
| 20 | Harnais d'évaluation in-UI | Personne ne le fait dans l'écosystème : c'est ce qui rendrait chaque autre changement jugeable |
| 21 | Nœuds d'abstraction « saga » | Multi-hop mal servi par un top-k plat ; RAPTOR/H-MEM en不同的是 |
| — | Migration de modèle d'embedding | **Volontairement non faite** : elle invalide les collections existantes et n'a pas le droit d'être décidée sans les mesures |

### Les trois décisions que le rapport recommande

1. **Réparer avant d'innover** (fait) : tant que le classement est faux, aucun benchmark ne mesure ce que l'utilisateur croit utiliser.
2. **Porter le modèle, pas le déploiement** : garder le modèle d'événements de VectFox (et ses 285 fichiers identiques, qui restent le meilleur mécanisme de merge) mais cesser d'hériter de ses hypothèses serveur.
3. **Mesurer avant de声称** : le harnais de rejeu (rang 20) conditionne les rangs 16 à 19.

---

## 6. Vérification

`npm test` = `eslint . && knip && jscpd && dependency-cruiser && vitest run`.

Sur l'état final : **292 fichiers de test passés, 4 527 tests passés, 6 ignorés, exit 0** — 13 nouveaux fichiers de test, 4 527 − 4 424 = **103 tests ajoutés** (et ~30 anciens mis à jour, dont 3 qui encodaient l'ancien contrat de la requête Standard).

Trois échecs sont apparus **seulement** dans la suite complète, jamais dans les runs focalisés des voies : le test du store qui mockait l'hôte au lieu de la façade, deux hints plus longs que la règle GUI-DNA d'une ligne, et le test du retry qui lisait les appels avant que le SHA-256 du cache ne se règle. Les trois sont corrigés.

L'e2e Playwright n'a pas été joué : il exige une TauriTavern vivante sur `100.102.50.77:7598` et un navigateur visible.

---

## 7. Branches et pushes

- `main` : le portage (`d2d1c4a6`), puis les réparations et optimisations (`026f7b39`) — **22 commits** depuis le début de la session.
- Branches conservées : `port/vectfox-dev-4.0.0`, `port/vectfox-dev-4.0.1` (le port), `feat/phase0-repairs` (le lot réparations, déjà mergé).
- `main` poussé vers `origin` (Samsli69/VectTauri). Ni `upstream` (lunarcadedigital) ni `vectfox` (Kritblade) n'ont reçu quoi que ce soit.
