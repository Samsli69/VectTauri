# 07 — Extensions concurrentes et adjointes de mémoire / RAG pour SillyTavern (et assimilés)

*Recherche web, sources primaires privilégiées (README GitHub, documentation officielle SillyTavern), consultées en décembre 2026. Aucune feature n'est affirmée sans URL ; « non vérifié » = non lu en source primaire ou absent des sources consultées. Les estimations d'effort sont des inférences de l'auteur, signalées comme telles.*

## Base de comparaison : ce que VectTauri a déjà

D'après `README.md` l. 40-130 et l. 3-5 du dépôt local :

- **EventBase** : un LLM extrait 0/1/plusieurs événements structurés par fenêtre de messages (schéma 1.4 : `event_type`, `importance`, `text`, `DateTime`, `cause`, `result`, `characters`, `locations`, `items`, `concepts`, `sub_tags`, `keywords`, `open_threads`, `should_persist`), stockés en vecteurs (backend Standard/Vectra ou Qdrant), retrouvés et injectés à chaque réponse.
- **Recherche hybride** : similarité vectorielle + score BM25 + filtres (importance, visibilité) + re-rank pondéré (similarité, importance, persistance, fraîcheur). Trois chemins : A1 Standard+BM25, A2 Standard+Hybrid (RRF navigateur), A3 Qdrant natif (sparse sur toute la collection, RRF et re-rank côté serveur ≥ 1.13, accès à Agent Mode).
- **Summarizer Injection** (N derniers événements toujours injectés), **Ghosting** (retrait du prompt des vieux messages déjà lus), **Agent Mode** (petit LLM planificateur de recherches multi-angles, Qdrant uniquement), **StoryArc** (liens typés entre événements, suivi de fils narratifs), **LoreBase** (un LLM choisit les entrées de lorebook pertinentes au lieu des mots-clés seuls), **Entity-Lore** (entrée de lorebook auto pour chaque personnage nommé récurrent).
- **Ajouts propres à VectTauri** (README l. 3) : transport Similharity intégré au WebView (aucun plugin serveur), Qdrant en direct, appels embedding/Jev depuis le WebView, **Story State** (note courte de situation injectée), **Core Facts** (événements épinglés toujours injectés), **Last retrieval** (trace de ce qui a été injecté/écarté et pourquoi).
- **Slash commands** `/vf-*` et **API publique** pour autres extensions.
- Positionnement explicite (README l. 99) : « ce n'est pas un tracker d'état… associez-le à un outil dédié comme MVU ».
- L'annexe `RAPPORT-AUDIT-annexe-idees.md` (idées 1-8 « architectures mémoire ») propose déjà, côté VectTauri : PageRank sur graphe événement-entité navigateur (idée 1), étiquettes de version current/earlier (idée 2), ancrage temporel par règles (idée 3), enrichissement lexical sparse par alias (idée 4), extraction consciente de la mémoire (idée 5), trackers d'état paresseux type Bookmarks (idée 6), couche chapitres/sagas sur temps contigu (idée 7), notes de changement pré-calculées (idée 8). Les fiches ci-dessous signalent quand un concurrent valide ou précède ces idées.

Échelle d'effort (inférence) : **S** = réutilise l'existant, days ; **M** = un module nouveau ; **L** = nouveau store/pipeline + UI ; **XL** = nouvelle architecture.

---

## 1. VectFox upstream — KritBlade/VectFox (fork de VectHare)

### Takeaway
VectTauri est un fork assumé de VectFox : l'upstream est à la fois l'ancêtre et le concurrent direct. À périmètre figé (4.1.27), VectTauri reprend « toutes les fonctionnalités » de VectFox et y ajoute le shim intégré, Story State, Core Facts et Last retrieval (README local l. 3).

### Cited Findings
- VectFox extrait les événements de chaque réponse, les garde en base vectorielle (Qdrant) et réinjecte ceux dont la réponse suivante a besoin ; il se positionne pour 300 à 5 000+ messages, récupération en ~3 s — [GitHub KritBlade/VectFox](https://github.com/KritBlade/VectFox)
- Principe « less is more » : EventBase ne résume pas le chat, il n'extrait que les événements importants, pour limiter le bruit en recherche — [GitHub KritBlade/VectFox](https://github.com/KritBlade/VectFox)
- **StoryArc** : chaque événement est relié aux événements antérieurs de son fil ; la recherche remonte la chaîne complète (exemple revendiqué : chaîne sur 500+ messages), au prix de 1 petit appel LLM par message pour les liens et potentiellement 8 000+ tokens injectés — [GitHub KritBlade/VectFox](https://github.com/KritBlade/VectFox)
- **LoreBase** : deux modes de sélection d'entrées de lorebook — « Fast and Cheap [Jev] » (recherche vectorielle → 100 candidates → petit modèle de décision oui/non Jev) et « High Accuracy » (le modèle LoreBase lit la liste et choisit) ; budget Lore, multi-lorebooks par chat, vue « Last reply's lore » — [GitHub KritBlade/VectFox](https://github.com/KritBlade/VectFox)
- Benchmark LoreBase revendiqué par l'auteur contre WorldsApart : 40+ tests sur 3 lorebooks de 300+/400+/1000+ entrées, moins d'entrées envoyées à qualité égale ou supérieure, dès ~1 s/réponse (chiffres auteur, non indépendants) — [GitHub KritBlade/VectFox](https://github.com/KritBlade/VectFox)
- **Entity-Lore** : entrée auto pour tout personnage nommé dès sa 10ᵉ apparition en événement, mise à jour tous les 30 événements ; exclut volontairement le dynamique (position actuelle, tenue, humeur) — [GitHub KritBlade/VectFox](https://github.com/KritBlade/VectFox)
- **Recent memory & Ghosting** : Summarizer Injection (15 événements récents par défaut) + Ghosting des messages bruts déjà vectorisés ; un chat de 2 000 messages enverrait autant de messages bruts qu'un chat de 200 — [GitHub KritBlade/VectFox](https://github.com/KritBlade/VectFox)
- **Agent Mode** : planificateur LLM qui génère des recherches sous d'autres angles (+ jusqu'à 5 événements manqués), Qdrant requis, désactivé quand StoryArc est actif (« Story-Arc is a step up of Agent mode ») — [GitHub KritBlade/VectFox](https://github.com/KritBlade/VectFox)
- **Multilingue réel** : tokenizers/stop-words par langue, et lorebook en chinois avec histoire en anglais (ou inverse) via LoreBase, là où les clés World Info natives ratent entre langues — [GitHub KritBlade/VectFox](https://github.com/KritBlade/VectFox)
- **Connection profiles SillyTavern** pour tous les appels (embedding, extraction, Jev…) ; anciens connecteurs manuels OpenRouter/vLLM retirés 3 mois après l'arrivée des profils — [GitHub KritBlade/VectFox](https://github.com/KritBlade/VectFox)
- Installation en 3 pièces : Qdrant + extension + **plugin serveur Similharity obligatoire** (`enableServerPlugins: true`, redémarrage ST), y compris pour le backend Standard — [GitHub KritBlade/VectFox](https://github.com/KritBlade/VectFox) ; [Doc install](https://github.com/KritBlade/VectFox/blob/main/Doc/getting-started/install.md)
- VectFox revendique une taxonomie en 4 mémoires (historique, lieux/concepts WI, infos statiques personnage WI, infos dynamiques tracker) et se limite aux n°1 et 3 ; le n°4 est délégué à son projet frère **mvu-helper** — [GitHub KritBlade/VectFox](https://github.com/KritBlade/VectFox) ; [Doc types-of-memory](https://github.com/KritBlade/VectFox/blob/main/Doc/getting-started/types-of-memory.md)
- API publique pour extensions tierces (lecture/recherche EventBase+LoreBase, ex. un summarizer peut déclarer quels messages ses résumés remplacent), slash commands `/vf-*` (dont `/vf-search` vers une variable), Database Browser, Query Tester, Summarizer preview — [GitHub KritBlade/VectFox](https://github.com/KritBlade/VectFox)
- Licence affichée AGPL-3.0 sur la page du dépôt (le README mentionne aussi « GPLv3 » en crédits — incohérence de source à vérifier avant toute réutilisation de code) — [GitHub KritBlade/VectFox](https://github.com/KritBlade/VectFox)

### Ce que VectTauri n'a pas (vs upstream courant)
- Suivi continu de l'upstream au-delà de 4.1.27 (README local l. 3 fige la base à `vectfox/Dev 805771b3`) : tout commit VectFox postérieur est **non vérifié** ici. Effort de rattrapage : continu, **M** par vague de portage (historique local l. 967-978 montre des portages groupés).
- Rien d'autre de majeur identifié dans le README upstream lu : les features listées ci-dessus sont toutes reprises par VectTauri selon son propre README (l. 84-97).

### Ce que VectTauri a en plus (vs upstream)
- Aucun plugin serveur à installer : shim Similharity dans le WebView, Qdrant en direct, embeddings et Jev appelés depuis le WebView (README local l. 3, 149, 706-718) — adapté à TauriTavern, mais **non compatible tel quel avec un SillyTavern stock** (l'upstream exige le plugin serveur).
- Story State, Core Facts, Last retrieval (README local l. 93-95) — absents du README upstream lu.
- Clé API Jev dédiée sous TauriTavern (les clés du profil hôte y sont masquées) (README local l. 733-740).

### Transposabilité
- Déjà transposé (fork). Le vrai enjeu est la **maintenance du delta** : chaque fonctionnalité upstream doit être re-portée en préservant le shim. Effort récurrent **M** par release.

### Gaps
- Diff exhaustif VectFox `main` vs base 4.1.27 : non vérifié (comparaison de code hors périmètre de cette fiche).

---

## Addendum — VectFox amont → VectTauri : héritage, ajouts propres, adaptations TauriTavern, risque de divergence

*Ajouté à la demande explicite de l'utilisateur (« ce projet est tiré du projet VectFox de KritBlade »), sur preuves locales : `README.md` du dépôt VectTauri et `git log` / refs du dépôt local (lecture seule, aucun code modifié). Les URLs GitHub renvoient à l'amont public.*

### Preuves d'ancrage (README + git)

- **Lignée revendiquée** : « Fork de **VectFox** (KritBlade), adapté à **TauriTavern**. VectTauri reprend toutes les fonctionnalités de VectFox jusqu'à la version **4.1.27** (`vectfox/Dev` `805771b3`) » — [README local l. 3](file:///home/sam/Documents/VectTauri/README.md) ; crédits l. 984-987 (KritBlade = VectFox/Similharity repris, Coneja Chibi = VectHare initial, Darkatse = TauriTavern, Lunarcade Digital/Samsli69 = adaptation).
- **Remote configuré** : `vectfox → https://github.com/KritBlade/VectFox.git` (`git remote -v`) ; refs locales distantes présentes : `vectfox/Dev`, `vectfox/main`, `vectfox/alpha`, `vectfox/Similharity-Plugin`, `vectfox/Similharity-Plugin-Dev`, `vectfox/v3`.
- **Pointe amont locale = base revendiquée** : `vectfox/Dev` culmine à `805771b3 chore: bump VectFox to 4.1.27` (2026-12-11) et `vectfox/main` à `f6875e16 Merge Dev into main: bump to 4.1.27` — c'est-à-dire qu'au dernier fetch local, **aucun commit amont post-4.1.27 n'est présent dans les refs** (date du fetch : non vérifiée ; fraîcheur GitHub au-delà des refs locales : non vérifiée). Les deux branches Similharity locales culminent toutes deux à `1118d29f … bump 4.0.5`, cohérent avec la parité portée (README l. 977).
- **Divergence d'historique quantifiée** : merge-base `HEAD ↔ vectfox/Dev` = `ad974975 chore: bump VectFox to 3.6.276` ; depuis cette base, **213 commits** côté Dev et **298 commits** côté VectTauri (`git rev-list --count`). L'historique n'est donc pas linéairement mergeable : le portage se fait par vagues explicites, pas par merge amont continu.
- **Vagues de portage tracées** (branches locales `port/vectfox-dev-4.0.0`, `port/vectfox-dev-4.0.1`, `port/vectfox-dev-4.1.9`, `port/vectfox-dev-4.1.19`, merge `59a0030d Merge branch 'port/vectfox-dev-4.1.27': vectfox dev 4.1.20 to 4.1.27, adapted to vecttauri`) et journal README l. 967 (→4.0.0), 972 (→4.1.9 + Similharity 4.0.2), 975 (4.1.10-11), 977 (→4.1.19 + Similharity 4.0.5), 978 (→4.1.27). Commits de port type : `52bd723f port: VectFox 4.1.10 and 4.1.11…`, `695c3d23 fix: the code ported from VectFox 4.1.12–4.1.19 names VectTauri's collections and texts…`, `a0cf89dc port: Similharity 4.0.3–4.0.5 in the built-in shim…`, `2a175113 feat: rebase VectTauri onto VectFox alpha with in-app Similharity`.
- **Compatibilité de surface préservée** : objet public toujours nommé `VectFox`, événements préfixe `vectfox_*`, slash `/vf-*`, identifiants d'UI préfixe `VectFox_` — seuls les réglages sont sous `extension_settings.vecttauri` (README l. 5). Les extensions écrites pour l'API publique VectFox fonctionnent donc sans changement.

### (1) Tableau héritage / ajouts propres / adaptations TauriTavern

| Fonctionnalité | VectFox amont hérité (preuve) | Ajouts VectTauri propres (preuve) | Adaptations TauriTavern (preuve) |
|---|---|---|---|
| EventBase, schéma événement 1.4 (`concepts`, `sub_tags`) | Porté en 4.0.0 : « concepts et `sub_tags` de l'événement (schéma 1.4) » (README l. 967) ; principe less-is-more amont — [GitHub VectFox](https://github.com/KritBlade/VectFox) | — | Collections/textes renommés VectTauri au portage (commit `695c3d23`) |
| StoryArc (liens typés, chaînes) | Amont : liens + marche de chaîne, ~1 appel LLM/msg — [GitHub VectFox](https://github.com/KritBlade/VectFox) ; porté dès les vagues 3.6.x/4.x (README l. 959-978) | Cache StoryArc par session, course IDF corrigée (lot H0, README l. 971) ; étiquettes d'événements périmés (branche `feat/outdated-event-labels`, merge dans l'historique local) | **Toujours par lots de 5** (vs réglage amont) et un seul toast modèle invalide/lot (README l. 978) |
| LoreBase Fast&Cheap [Jev] + High Accuracy, descriptions d'entrées | Amont : Jev 100 candidates → oui/non, ou LLM choisit — [GitHub VectFox](https://github.com/KritBlade/VectFox) ; descriptions + High Accuracy qui les lit portés en 4.0.0 (README l. 967) ; Gemini Decision en 4.1.12-19 (l. 977, commit local `c5a5831f`) | Trace du cache de prompt LoreBase (Phase 0, l. 969) ; entrée Jev comptée dans la file de son profil (port 4.1.27, l. 978) | Jev appelé depuis le WebView (`builtin-decisions.js`, route `/systemone`, l. 717) ; boîte **Jev API key** Tauri-only (l. 735-740, commit `012851d` l. 964) car l'hôte masque les clés |
| Entity-Lore (10 événements → entrée, catch-up /30) | Amont — [GitHub VectFox](https://github.com/KritBlade/VectFox) ; porté depuis `vectfox/alpha` (commit `bd59ca3`, README l. 959) | Panneau qui compte les noms restants / « Stopped by you » (port 4.1.27, l. 978) | Écritures via l'API publique adaptée au transport intégré (l. 965) |
| Summarizer Injection + Ghosting | Amont : 15 événements récents, ghosting messages lus — [Doc recent-memory](https://github.com/KritBlade/VectFox/blob/main/Doc/features/recent-memory.md) ; ghosting sur messages lus porté en 4.0.0 (l. 967) | Lecture Summarizer bornée par son exécution (l. 976) ; attente auto-sync avant composition du prompt (README l. 424) | Vecteurs Standard servis par `/api/vector/*` du moteur Rust TauriTavern (l. 708) |
| Agent Mode (planificateur multi-recherches) | Amont, Qdrant requis, désactivé si StoryArc — [GitHub VectFox](https://github.com/KritBlade/VectFox) | Annulation planner/recherches du tour (commits locaux `c6a58630`, vague 4.1.x) | Qdrant requis (l. 841) ; appels via Connection Manager de l'hôte (l. 731) |
| Recherche A1/A2/A3, RRF, re-rank | Moteur amont repris tel quel dans ses grandes lignes (README l. 116-123) | Phase 0/1 : classement Standard réparé (BM25 actif, vecteurs hôte), cache embeddings LRU 256 + unique isolé par appelant, plafond Search pieces, passe IDF par tranches, Database Browser paginé/récap filtré serveur (l. 969-971) | Qdrant REST direct + sparse/RRF/formula ≥1.13 côté shim (l. 753-759) ; annulation dans le transport intégré (l. 972) |
| Slash `/vf-*`, API publique, Database Browser, Query Tester | Amont — [GitHub VectFox](https://github.com/KritBlade/VectFox) ; slash + écritures API portés en 3.6.295 (l. 965) ; surface publique inchangée (l. 5) | Last retrieval avec composantes du score, relu sous l'UUID du chat (H0, l. 971 ; détail l. 795-805) | Écritures API publique Qdrant-only (`backend-unsupported` ailleurs, l. 842) |
| Multilingue (tokenizers, lorebook ≠ langue du chat) | Amont — [Doc multi-language](https://github.com/KritBlade/VectFox/blob/main/Doc/features/multi-language.md) | — | Sentence tokenizer-lock héritée ; non vérifié au-delà du README local |
| Connection profiles ST/Tauri | Amont : profils pour tous les appels, retrait des manuels OpenRouter/vLLM 3 mois après — [GitHub VectFox](https://github.com/KritBlade/VectFox) | Menu Reasoning effort None/Minimal/Low/Model default (section « Ajouts propres » l. 742-749 ; commit `a18b11e`, l. 962) | Manuels OpenRouter/vLLM encore listés « en voie de retrait » (l. 843) ; clés recopiées localement car l'hôte ne renvoie que des clés masquées (l. 722-729) |
| Story State (note de situation injectée, lock/undo/rebuild) | — absent du README amont lu | **Propre** : section dédiée l. 761-781 ; réglages exposés commit `fef53ee` (l. 955) ; éditeur + Undo + retrait du prompt quand coupé (H0, l. 971) | Bloc `<VectTauriStoryState>` dans le prompt de l'hôte (l. 781) |
| Core Facts (épinglage, auto-pin persistant ≥8) | — absent du README amont lu | **Propre** : l. 783-793 ; H0 : backend courant/Qdrant Cloud, lecture par IDs bornée timeout, dédup/cache (l. 971) | Épingles suivent branche/fenêtre relue via le backend intégré (l. 974) |
| Presence hints, Event variety, Swipe-search reuse | — (non présents dans le README amont lu ; non vérifié exhaustif) | **Propres (git log local)** : `e95f4d36 feat: the memory block marks the characters present…`, `ce0359fb feat: repeated event types cede memory-block seats…`, `3f895a5d feat: a swipe or regenerate reuses the last reply's memory search…` (merges `ed47c011`, `8809d5d3`, `b425832b`) — le README ne les documente pas tous (**non vérifié** ligne à ligne) | Réutilisation de recherche au swipe adaptée aux writes/pins de l'hôte (commits `b16b0f48`) |
| Transport / exécution | Amont : extension navigateur + **plugin serveur Similharity obligatoire** (`enableServerPlugins`, redémarrage ST) — [Doc install](https://github.com/KritBlade/VectFox/blob/main/Doc/getting-started/install.md) | Parité shim suivie par vagues : 4.0.0 (l. 967), 4.0.2 (l. 972), 4.0.5 (l. 977) ; ordre d'écritures/sécurité des requêtes (l. 714-715) | **Aucun plugin Node/serveur** : routes `/api/plugins/similharity/*` servies dans le WebView (l. 706-718) ; embeddings OpenRouter/Custom/vLLM depuis le WebView (l. 716) ; console des clés : seule `builtin-credentials.js` lit `/api/secrets/find` (test `credential-safety`, l. 941) |
| Auto-sync new chats | Amont 4.1.2x : branche/checkpoint annoncés nouvelle histoire, question Cancel par défaut (port l. 978 ; commits amont `755acb6b`, `c81c9fa8`) | Implémentation locale antérieure au merge 4.1.27 (commits `342f998e`, `412ecd4d`, merge `17e0b707`) | **Sans effet dans une branche** (adaptation explicite, l. 978 ; fix local `d2d31598`) |
| Vue Standard/Advanced, exécutions minutées | Portés en 4.1.9 (l. 972) | — | Annulation propagée au transport intégré (l. 972) |
| Import/fork gardant vecteurs+hash exportés | Porté en 4.1.20-27 (l. 978 ; amont `35e6757a`, `35c5eca5`) | — | Vecteurs copiés transmis à TauriTavern par le transport intégré, import via l'insert du backend (l. 978 ; fixes locaux `9e02d71a`, `cf908b08`) |

### (2) Ce que l'amont fait de mieux ou différemment — non porté tel quel, ou modifié

À version égale (4.1.27), **aucune feature du README amont lu n'a été identifiée comme absente de VectTauri** : l'écart est dans le *substrat* et dans des choix d'adaptation/recul assumés, pas dans le catalogue (voir §1 ci-dessus). Concrètement :

1. **Portée d'hôte** : l'amont tourne dans SillyTavern stock (extension + plugin serveur + Qdrant local/cloud, [Doc install](https://github.com/KritBlade/VectFox/blob/main/Doc/getting-started/install.md)) ; VectTauri est adapté à TauriTavern/WebView — aucun module Rust fourni (README l. 844), pas de plugin Node. L'amont a donc une portée écosystème que le fork n'a pas ; le fork a en échange zéro installation serveur.
2. **Embeddings `transformers`** : VectTauri répond `501` sur `/get-embedding` et `/batch-embeddings` avec Qdrant et pour Test connection (seul `transformers` et une clé OpenRouter absente, README l. 839) — sur Standard, TauriTavern calcule lui-même. L'amont, via son plugin serveur, n'a pas cette limite documentée (**non vérifié** au-delà : le README local ne décrit que le comportement du shim).
3. **Clés d'API** : amont = clés dans les secrets/profils SillyTavern côté serveur ; VectTauri doit garder des copies locales (store d'extension, jamais les réglages, l. 724) et imposer de recoller les clés une fois après migration (l. 839-840), + une boîte Jev dédiée. Friction propre au fork, testée par `credential-safety` (l. 941).
4. **Concurrence StoryArc** : l'amont expose « Events at once » (curseur, jusqu'à 8 sur OpenRouter, 1 recommandé en local — [GitHub VectFox](https://github.com/KritBlade/VectFox)) ; VectTauri fige les liens « toujours par lots de 5 » (adaptation 4.1.27, l. 978) — perte du réglage fin pour modèles locaux lents, gain de simplicité/prévisibilité.
5. **Retrait des modes manuels OpenRouter/vLLM** : l'amont les retire 3 mois après les profils ([GitHub VectFox](https://github.com/KritBlade/VectFox)) ; VectTauri les liste encore « en voie de retrait » (l. 843) — retard de convergence assumé ou en cours, **non vérifié** au code.
6. **Documentation amont multilingue et branche alpha** : README EN/ZH/JP/KR amont ([GitHub VectFox](https://github.com/KritBlade/VectFox)) ; la ref locale `vectfox/alpha` culmine à `c87b5009 docs: explain each StoryArc tab…` — le portage doc ligne-à-ligne de cette branche est **non vérifié** (VectTauri a réécrit sa doc pour TauriTavern : commits `5c132c57`, `9b1e44a1`).
7. **Composant Similharity versionné séparément** (`Similharity-Plugin` / `-Dev`, 4.0.5 en refs locales) : côté amont, un fix serveur se déploie dans le plugin ; côté VectTauri, chaque fix doit être **ré-implémenté dans le shim** (parité 4.0.0 → 4.0.2 → 4.0.5, l. 967/972/977) — c'est le point de divergence structurel n°1.

### (3) Risque de divergence de fork : corrections non portées et coût de re-port

**État au moment de l'audit (preuves locales)** : pointe `vectfox/Dev` locale = `805771b3` (4.1.27) = exactement la base revendiquée ; merge `59a0030d` vient d'intégrer 4.1.20→4.1.27 « adapted to vecttauri ». Autrement dit, **dans les refs fetchées localement, aucun commit amont n'est actuellement en retard**. Le risque est prospectif et structurel :

- **Vitesse amont** : le log local de `vectfox/Dev` montre 4.1.21→4.1.27 en deux jours (8-11 déc. 2026, commits `a364aa67`…`805771b3`) — les vagues de portage doivent être fréquentes sous peine de retard rapide (inférence à partir des dates locales).
- **Non-linéarité** : 213 vs 298 commits depuis la base commune 3.6.276 → pas de `git merge` amont réaliste ; chaque vague = branche `port/vectfox-dev-X.Y.Z` + adaptation (renommage collections/textes, clé de réglages `vecttauri`, seam transport) + tests. Le diff du seul merge 4.1.27 touche déjà, à titre d'illustration (`git show --stat 59a0030d`), `story-arc-links.js`, `entity-lore.js`, `collection-export.js`, `lorebase-keys.js` et une demi-douzaine de fichiers de tests — i.e. **M** par vague mineure typique, **L** quand une vague touche le schéma (ex. 4.0.0 : schéma 1.4 + parité Similharity 4.0.0, l. 967) ou le plugin.
- **Fichiers chauds identifiés par les vagues passées** : transport intégré/shim (sécurité des requêtes, ordre d'écritures — un retard y est un risque sécurité, pas seulement fonctionnel), collection-export/import (hash/vecteurs), StoryArc liens, LoreBase keys/vectors, file d'appels/Jev. À l'inverse, les vagues docs/petits fixes sont **S** (ex. 4.1.10-11 = un commit de port `52bd723f`).
- **Surface propre qui s'épaissit** : Story State, Core Facts, Last retrieval, presence hints, event variety, swipe-reuse, repairs H0/Phase0/Phase1 (README l. 969-971) se branchent sur les mêmes modules que l'amont (retrieval, injection, collections) → chaque portage futur doit arbitrer des conflits sémantiques, pas seulement textuels.
- **Filet existant** (preuves) : remote `vectfox` configuré ; journal de portage README l. 949-978 servant de ledger ; tests `credential-safety`, graphe d'imports, `host-imports`/`profile-request-signal` — mais ces deux derniers sont ignorés sans checkout voisin et Playwright exige une instance TauriTavern (l. 941-943) : le filet est **partiel hors environnement TauriTavern**.
- **Recommandation (inférence)** : traiter le re-port comme un rituel borné — fetch + comptage `HEAD..vectfox/Dev` à cadence fixe, vague dès qu'un fix touche shim/schéma/sécurité, checklist de parité Similharity séparée des features, et ledger README mis à jour à chaque vague (déjà la pratique observée).

### Gaps de l'addendum
- Actualité GitHub amont au-delà du dernier fetch local des refs `vectfox/*` : non vérifiée (pas de `fetch` réseau effectué pendant cette mission lecture-seule).
- Diff exhaustif fichier par fichier amont 4.1.27 vs VectTauri : non effectué ; les écarts listés en (2) reposent sur README amont lu en §1, README local et `git log` local.

---

## Addendum n°2 — Triangulation des trois objets « Vect* » : VectFox (KritBlade) → VectTauri lunarcadedigital → VectTauri Samsli69 (ce dépôt)

*Remotes vérifiées par le coordinateur et par `git remote -v` local : `origin = Samsli69/VectTauri` (dépôt audité, `main = 59a0030d`), `upstream = lunarcadedigital/VectTauri`, `vectfox = KritBlade/VectFox`. Recherche web réelle effectuée pour les trois dépôts (URLs ci-dessous) + `git log`/manifests locaux en lecture seule.*

### Les trois objets

| | **VectFox — KritBlade** (amont originel) | **VectTauri — lunarcadedigital** (préexistant, intermédiaire) | **VectTauri — Samsli69** (= ce dépôt audité) |
|---|---|---|---|
| Dépôt | https://github.com/KritBlade/VectFox | https://github.com/lunarcadedigital/VectTauri | https://github.com/Samsli69/VectTauri (page GitHub : « forked from lunarcadedigital/VectTauri ») |
| Rôle dans la lignée | Projet mère : extension mémoire SillyTavern (EventBase/StoryArc/LoreBase/AgentMode/Qdrant + plugin serveur Similharity), lui-même fork de VectHare (Coneja Chibi) — [GitHub VectFox](https://github.com/KritBlade/VectFox) | Première adaptation TauriTavern : « Fork of VectFox… built-in Similharity layer that runs entirely on-device — no server, no Termux » — [GitHub lunarcadedigital/VectTauri](https://github.com/lunarcadedigital/VectTauri) | Fork publié du précédent, rebasé sur VectFox alpha puis porté par vagues jusqu'à 4.1.27 (voir addendum n°1) |
| Version (manifest.json) | `4.1.27`, `similharity_minimum_version: 4.0.0`, auteur manifest « Kritbalde » [sic], interceptor `vectfox_rearrangeChat` — https://raw.githubusercontent.com/KritBlade/VectFox/main/manifest.json | `1.1.0`, auteur « Lunarcade Digital », sans champ `similharity_minimum_version`, interceptor `vecttauri_rearrangeChat`, description « Advanced RAG system with temporal decay, importance weighting, and intelligent chunking » — https://raw.githubusercontent.com/lunarcadedigital/VectTauri/main/manifest.json | `2.0.0`, auteur toujours « Lunarcade Digital », `similharity_minimum_version: 4.0.0` (aligné amont), description « VectFox for TauriTavern: EventBase, StoryArc, Agent Mode, LoreBase and direct Qdrant » — https://raw.githubusercontent.com/Samsli69/VectTauri/main/manifest.json |
| Historique / statut visible | 90 étoiles, 9 forks au moment de la lecture §1 ; branches `main`/`Dev`/`alpha`/Similharity-Plugin(-Dev) | Public, **10 étoiles, 2 forks, 64 commits**, créé fin oct. 2026 (métadonnées de recherche), 1 issue ouverte (#2 « 404 from Qdrant Cloud routing », 24 nov. 2026) — https://github.com/lunarcadedigital/VectTauri ; pointe locale `upstream/main = b05d7b9f` (18 nov. 2026) | Public, **1 918 commits** affichés (historique hérité VectFox inclus), 0 étoile / 0 fork au moment de la lecture ; `origin/main = 59a0030d` = exactement le dépôt audité |
| Arborescence | `src/` (features), `Doc/` riche, README EN/ZH/JP/KR | Racine ancienne : `core/`, `backends/`, `providers/`, `ui/`, `utils/`, `Migration/`, `Doc/` réduit (Qdrant_install, dev_helper, stop_words…) — https://github.com/lunarcadedigital/VectTauri | `src/` alignée amont VectFox ; les anciens dossiers racine lunarcade ont été supprimés (48 fichiers hérités retirés au lot H0, README l. 971) ; `vecttauri-research/` et rapports d'audit présents |
| Licence affichée | AGPL-3.0 (page) / « GPLv3 » en crédits README — incohérence déjà notée §1 | Badge AGPL-3.0 mais section README « MIT License » — **incohérence à ne pas trancher sans lire les LICENSE** (non vérifié ici) | README local l. 989 : GPLv3, voir LICENSE (non vérifié au-delà) |

### Ce que vaut le VectTauri préexistant de lunarcadedigital

- **C'est lui qui a créé le concept « VectTauri »** : premier fork TauriTavern de VectFox avec Similharity intégré on-device (moteur natif TauriTavern Rust+redb revendiqué, embeddings Transformers locaux par défaut, Ollama/OpenRouter/vLLM en option, LLM EventBase via OpenRouter/vLLM/Custom avec clé/modèle propres dans les réglages de l'extension) — [README lunarcadedigital](https://github.com/lunarcadedigital/VectTauri)
- **Features propres revendiquées/lues** (README + log local `upstream/main`, 64 commits oct.–nov. 2026) : reprise de vectorisation interrompue (*Resume* avec fingerprints, `Start From Message` devant rester à 1) ; modèle de backup automatique pour l'extraction EventBase (`88d95a51 feat: optional backup model…`, `211617fd` fallback collant, bouton Test Backup) ; mode langue indonésienne + stopwords Sastrawi (`9b00d8ae`, `1234841c`) ; providers Electron Hub/Custom (`bec550b5`) ; Search Debug modal exportable (`adb6c915`) ; défauts relevés en dernier commit (`b05d7b9f` top-K 10→15, max events/window 3→5).
- **Story State y est né** : la branche `experimental` lunarcade contient `11339e87 feat: Story State, an always-injected auto-updating current-situatio…`, `965cad83 …rebuild from the whole chat, on by default`, `b1d5ea52 …build the Story State note after a full Vectorize Content run` (log local `upstream/experimental`). Précision d'attribution par rapport au tableau de l'addendum n°1 : Story State est « propre à la lignée VectTauri » **dès lunarcadedigital**, puis développé/structuré côté Samsli69 (commit `fef53eec feat: expose Story State and Core Facts controls`, après le rebase `2a175113`).
- **Statut** : dépôt petit (64 commits, 10 étoiles), pointe locale datée du 18 nov. 2026, une issue ouverte sur le routing Qdrant Cloud — actif en nov. 2026, rythme postérieur **non vérifié** (les snapshots Tavernary lus en recherche fluctuent : « last activity 7d/21d ago » selon la page, à ne pas figer comme fait).

### Chaîne de filiation vérifiée localement

- `upstream/main` (lunarcade, `b05d7b9f`) est un **ancêtre direct** de `HEAD` : merge-base = `b05d7b9f` lui-même, **0 commit** dans `upstream/main` absent de HEAD, 1 854 commits HEAD devant. Le dépôt audité descend donc bien de lunarcadedigital — pas d'un VectTauri tiers.
- Puis **rebase sur VectFox alpha** (`2a175113 feat: rebase VectTauri onto VectFox alpha with in-app Similharity`), d'où l'arborescence `src/features/…` actuelle et l'historique long (1 918 commits affichés) ; ensuite portages par vagues jusqu'à VectFox 4.1.27 (addendum n°1).
- Conséquence mesurable du rebase : `git diff upstream/main HEAD` ≈ 865 fichiers touchés (ordre de grandeur, insertions incluses). Au grep local, les features lunarcade **backup model**, **indonésien/Sastrawi** et **Search Debug** ne réapparaissent ni dans `src/` ni dans le README de HEAD (`git grep` vide) — donc abandonnées ou renommées pendant le rebase (**non vérifié** au-delà du grep : un renommage silencieux resterait indétecté). En revanche **Electron Hub** survit dans le shim (`src/features/vector-backend/builtin-embedding.js`, `standard.js`, `builtin-qdrant.js` au grep local).

### Ce que l'audit doit attribuer à chacun

| Objet | Attribuer à | Ne pas attribuer |
|---|---|---|
| EventBase, StoryArc, LoreBase/Jev, Entity-Lore, AgentMode, Ghosting/Summarizer, recherche A1/A2/A3, API publique/« `/vf-*` » | **KritBlade / VectFox** (amont originel, lui-même héritier de VectHare/Coneja Chibi) — [GitHub VectFox](https://github.com/KritBlade/VectFox) | Ni à lunarcadedigital ni à Samsli69 comme inventions |
| Nom « VectTauri », adaptation TauriTavern on-device sans plugin serveur (idée du shim), Resume de vectorisation, Story State (naissance), backup-model/indonésien/Search Debug (état lunarcade) | **Lunarcadedigital** (v1.1.0) — [GitHub lunarcadedigital/VectTauri](https://github.com/lunarcadedigital/VectTauri) | À Samsli69 pour la paternité du concept |
| Rebase sur VectFox alpha/Dev à parité 4.1.27, shim intégré dans le WebView (parité Similharity 4.0.0→4.0.5), Qdrant direct vu de TauriTavern, clés locales/Jev box, Core Facts, Last retrieval, repairs Phase0/1/H0, présence/variété/swipe-reuse (git log), version manifest 2.0.0, README/audits français | **Samsli69** (= ce dépôt, `origin`, `main 59a0030d`) — [GitHub Samsli69/VectTauri](https://github.com/Samsli69/VectTauri) | À lunarcadedigital (v1.1.0, autre arborescence, autres défauts) ni à KritBlade |
| Toute phrase « VectTauri fait X » sans dépôt nommé | À **bannir** du rapport final : toujours préciser `lunarcadedigital@1.1.0` ou `Samsli69@2.0.0/main@59a0030d` | — |

### Ce qui reste non vérifié

- Activité lunarcadedigital postérieure à la pointe locale `b05d7b9f` (18 nov. 2026) au-delà des refs fetchées : non vérifiée (aucun `fetch` réseau local effectué ; les pages web lues donnent 64 commits, cohérent avec la ref locale).
- Licence applicable à chaque dépôt (AGPL-3.0 vs MIT vs GPLv3 affichés de façon incohérente) : non tranché, fichiers LICENSE non lus en détail.
- Sort exact des features lunarcade backup-model/indonésien/Search Debug dans HEAD (abandon vs renommage) : grep négatif seulement.
- Lien éventuel entre l'issue lunarcade #2 (404 Qdrant Cloud) et les correctifs Qdrant Cloud du lot H0 côté Samsli69 : plausible, **non vérifié** (aucune mention croisée lue).
- Date et auteur du fork GitHub `Samsli69 ← lunarcadedigital` au-delà de l'affichage de la page : non vérifiés.

---

## 2. ST-BME (Bionic Memory Ecology) — Youzini-afk/ST-Bionic-Memory-Ecology

### Takeaway
Le concurrent structuré le plus ambitieux : graphe de connaissances LLM (pas seulement des événements), diffusion sur graphe au rappel, architecture cognitive POV, et surtout une couche « history safety » (rollback/rejeu après édition/swipe/suppression) que VectTauri n'a pas en équivalent décrit.

### Cited Findings
- Extraction automatique après chaque réponse de nœuds typés (personnages, événements, lieux, règles, fils de l'intrigue, réflexions, mémoires subjectives), pipeline par défaut en deux étapes objectif + subjectif/POV, exclusion des balises de raisonnement (`think`/`analysis`/`reasoning`) — [README.en ST-BME](https://github.com/Youzini-afk/ST-Bionic-Memory-Ecology/blob/main/README.en.md)
- Rappel multi-couches : pré-filtrage vectoriel, **diffusion sur graphe**, boost lexical, découpage multi-intentions, **échantillonnage de diversité DPP**, re-rank LLM optionnel, injection par buckets, cartes de rappel persistantes par message — [README.en ST-BME](https://github.com/Youzini-afk/ST-Bionic-Memory-Ecology/blob/main/README.en.md)
- **Architecture cognitive** : mémoires POV personnage / POV utilisateur / monde objectif, pondération par région spatiale, timeline narrative — [README.en ST-BME](https://github.com/Youzini-afk/ST-Bionic-Memory-Ecology/blob/main/README.en.md)
- Maintenance : petits résumés, rollup de résumés, réflexion, consolidation, compression automatique, **oubli actif** (archivage/déclassement), le tout journalisé et réversible (undo) — [README.en ST-BME](https://github.com/Youzini-afk/ST-Bionic-Memory-Ecology/blob/main/README.en.md)
- **History safety** : hash par message traité ; détection delete/edit/swipe/reroll ; rollback des lots et vecteurs affectés puis ré-extraction depuis le point de changement ; un reroll réutilise le rappel persistant du tour utilisateur parent sans relancer le planner ; protection contre les vues tronquées « derniers N messages » — [README.en ST-BME](https://github.com/Youzini-afk/ST-Bionic-Memory-Ecology/blob/main/README.en.md) ; [doc history-safety](https://github.com/Youzini-afk/ST-Bionic-Memory-Ecology/blob/main/docs/features/history-safety.md)
- Persistance par chat (jamais partagée entre chats d'une même carte) : OPFS/IndexedDB sur ST standard, chat-state Luker, SQL Authority ; Cloud Sync navigateur, backup/restore, rebuild, réparations — [README.en ST-BME](https://github.com/Youzini-afk/ST-Bionic-Memory-Ecology/blob/main/README.en.md)
- Visualisation : graphe force-directed Canvas (vues realtime/cognitive/summary, vue mobile) — [README.en ST-BME](https://github.com/Youzini-afk/ST-Bionic-Memory-Ecology/blob/main/README.en.md)
- Système de « task presets » unifié (extraction, rappel, compression, réflexion, consolidation, planification) avec regex, World Info et rendu EJS ; runtime « Agent » optionnel où le modèle choisit profondeur de rappel et capacités du tour (tool-calling requis, configuré dans BME) — [README.en ST-BME](https://github.com/Youzini-afk/ST-Bionic-Memory-Ecology/blob/main/README.en.md)
- Intégration **ENA Planner** (défaut off, explicite) : planification pré-envoi limitée aux nouveaux messages utilisateur — [README.en ST-BME](https://github.com/Youzini-afk/ST-Bionic-Memory-Ecology/blob/main/README.en.md)
- Optimisations long chat : masquage des anciens tours, limitation des tours rendus, accélération Native/WASM « gray rollout » fail-open — [README.en ST-BME](https://github.com/Youzini-afk/ST-Bionic-Memory-Ecology/blob/main/README.en.md)
- Limites déclarées par l'auteur : qualité dépendante du LLM d'extraction et des embeddings, CORS en mode embedding direct, coût résiduel sur très longs chats, rollback dépendant de la couverture du journal — [README.en ST-BME](https://github.com/Youzini-afk/ST-Bionic-Memory-Ecology/blob/main/README.en.md)

### Ce que VectTauri n'a pas
- **Diffusion de graphe au rappel** sur graphe événement-entité (l'annexe idée 1 propose exactement un PageRank navigateur, non implémenté ; StoryArc marche par liens typés avec appels LLM, Qdrant only). Effort **M** (inférence, convergence avec l'annexe).
- **Partition cognitive POV** (qui sait quoi, filtrée à l'injection) : VectTauri stocke des événements objectifs uniques. Effort **L**.
- **DPP / sélection diversifiée** sous budget : le re-rank VectTauri est pondéré score, sans terme de diversité explicite décrit au README. Effort **S-M**.
- **History safety par rollback-rejeu** après edit/swipe/delete : VectTauri a des mécanismes de relecture/fork (annexe et README historique), mais aucun équivalent « rollback batch + vecteurs + ré-extraction depuis le point de changement » décrit en l. 40-130 — **non vérifié** dans le code. Effort **L**.
- **Oubli actif / compression / consolidation journalisés réversibles** et **résumés en couches (rollup)** : l'annexe idées 7-8 les propose sans implémentation. Effort **L**.
- Stockage navigateur OPFS/IndexedDB par chat sans serveur ni Qdrant : VectTauri dépend de Qdrant ou du backend Standard adossé à ST. Effort **L** (autre backend).
- Cartes de rappel persistantes par message et graphe interactif temps réel : **non vérifié** côté VectTauri (Last retrieval existe, mais sa persistance par message n'est pas décrite dans les lignes lues). Effort **M**.

### Ce que VectTauri a en plus
- **Recherche hybride serveur Qdrant** (dense + sparse BM25/RRF sur toute la collection, re-rank serveur) ; ST-BME fait du vectoriel + graphe + lexical côté extension, sans base vectorielle dédiée revendiquée — [README A1/A2/A3 local l. 116-123](file:///home/sam/Documents/VectTauri/README.md)
- **LoreBase sémantique (Jev/LLM)** pour décider des entrées de lorebook entières : ST-BME n'a pas d'équivalent revendiqué (ses task presets injectent du WI dans les prompts de tâches, ce qui est différent) — [README.en ST-BME](https://github.com/Youzini-afk/ST-Bionic-Memory-Ecology/blob/main/README.en.md)
- **Entity-Lore auto** (entrées NPC écrites automatiquement) et **Ghosting** intégré à Summarizer Injection ; ST-BME masque aussi les anciens tours, mais via son propre système de hide, pas couplé à une injection d'événements récents de la même façon (détail d'implémentation, inférence).
- Schéma d'événement riche et stable (cause/result/open_threads/importance) là où ST-BME manipule des nœuds de graphe génériques + ops structurées.

### Transposabilité
- Diffusion graphe + diversité DPP : **M**, s'appuie sur les liens StoryArc et les entités déjà extraites (annexe idée 1).
- History safety rollback-rejeu : **L**, nécessite hash par fenêtre + journal de maintenance rejouable (une partie existe via les window records, cf. annexe idée 5).
- POV cognitif : **L**, nouveau schéma d'extraction (qui sait/quand) + filtrage par locuteur au rappel ; risque d'erreurs d'attribution (cf. aussi Smart-Memory §3).

### Gaps
- Formules/seuils exacts de diffusion et DPP : docs algorithms en chinois seulement selon l'auteur — [README.en ST-BME](https://github.com/Youzini-afk/ST-Bionic-Memory-Ecology/blob/main/README.en.md) ; non vérifié en détail.

---

## 3. Smart Memory — senjinthedragon/Smart-Memory

### Takeaway
L'approche « tiers toujours présents » : faits long-terme par personnage (inter-chats), mémoire de session, résumé glissant, scènes, arcs ouverts/résolus, plus trois couches que VectTauri n'a pas : **Perspectives & Secrets** (épistémique par personnage), **State Ledger** (état physique courant par entité) et **Continuity Checker** avec auto-réparation.

### Cited Findings
- Mémoire long-terme par personnage, persistante entre chats, avec consolidation automatique et **retrait des faits remplacés** (« Alex no longer distrusts Finn » retire l'ancien fait) ; déclencheurs d'activation auto-dérivés qui boostent le score et placent le souvenir près du prompt — [GitHub senjinthedragon/Smart-Memory](https://github.com/senjinthedragon/Smart-Memory)
- Mémoire de session (détails du chat courant, consciente du long-terme pour éviter les doublons) et résumé glissant incrémental (seuls les nouveaux messages sont pliés) — [GitHub senjinthedragon/Smart-Memory](https://github.com/senjinthedragon/Smart-Memory)
- Détection de scènes (sauts temporels, changements de lieu, diviseurs `---`, changements de partenaire) avec résumé de scène conservé — [GitHub senjinthedragon/Smart-Memory](https://github.com/senjinthedragon/Smart-Memory)
- **Story arcs** : fils non résolus suivis, fermés avec résumé quand résolus ; arcs **épinglables** au niveau personnage (ou groupe) pour les histoires continuées sur plusieurs chats ; section « Resolved Threads » avec re-open/remove — [GitHub senjinthedragon/Smart-Memory](https://github.com/senjinthedragon/Smart-Memory)
- **Canon** : document narratif en prose généré depuis les résumés d'arcs résolus + faits long-terme importants, slot dédié, porté entre chats — [GitHub senjinthedragon/Smart-Memory](https://github.com/senjinthedragon/Smart-Memory)
- Profils régénérés après extraction : état personnage (émotion, buts, posture relationnelle), état monde, matrice relationnelle directionnelle avec confiance ; historique de relations en descripteurs pondérés (`trusting(high), cautious(medium)`, max 6/pair) — [GitHub senjinthedragon/Smart-Memory](https://github.com/senjinthedragon/Smart-Memory)
- **Perspectives & Secrets** : à chaque rupture de scène, carte de connaissances par personnage en 5 tags épistémiques (`knows`, `suspects`, `believes` faux, `unaware`, `hiding` envers quelqu'un) ; seul le bloc du personnage qui répond est injecté en privé ; souvenirs non-témoignés étiquetés `[secondhand]` ; sections spoiler repliées avec confirmation — [GitHub senjinthedragon/Smart-Memory](https://github.com/senjinthedragon/Smart-Memory)
- **Entity Registry** : entités typées (personnage/lieu/objet/faction/concept), timeline par entité, merge d'entités, graphe force-directed avec flèches de supersession — [GitHub senjinthedragon/Smart-Memory](https://github.com/senjinthedragon/Smart-Memory)
- **State Ledger** : cartes d'état courant par type d'entité (personnage : lieu, blessures, tenue, humeur, but, objets portés ; objet/place/faction équivalents), scopé au chat, éditable à la main — [GitHub senjinthedragon/Smart-Memory](https://github.com/senjinthedragon/Smart-Memory)
- **Continuity Checker** : outil manuel (`/sm-check`) ou auto sur Profile B (modèles hébergés) après chaque réponse ; option « Auto-repair » qui injecte une note corrective one-shot à la réponse suivante, annulable avant envoi — [GitHub senjinthedragon/Smart-Memory](https://github.com/senjinthedragon/Smart-Memory)
- Group chats : store mémoire indépendant par personnage, injection des souvenirs du seul personnage qui répond, sélecteur dans les réglages — [GitHub senjinthedragon/Smart-Memory](https://github.com/senjinthedragon/Smart-Memory)
- Token budget par tiers avec barre de visualisation, bandeau rouge quand un tier tronque, et **auto-tune des budgets** (+15 % sur la demande observée, jamais sous les défauts) — [GitHub senjinthedragon/Smart-Memory](https://github.com/senjinthedragon/Smart-Memory)
- **Read-only mode** par chat (rien n'est écrit dans l'historique permanent ; à la sortie, *commit* avec extraction complète ou *discard* avec purge + masquage des messages de la fenêtre), warning si checkpoint/branche créé sans read-only (le long-terme ne rollback pas sur branche) — [GitHub senjinthedragon/Smart-Memory](https://github.com/senjinthedragon/Smart-Memory)
- Outillage qualité modèle : bouton « Test Extraction Model » (3 scénarios figés, 5 tiers évalués avant engagement), recommandations de modèles locaux testés (RTX 2080 8 Go), profils Profile A (local/low-VRAM, certaines couches off par défaut) / Profile B (hébergé) — [GitHub senjinthedragon/Smart-Memory](https://github.com/senjinthedragon/Smart-Memory)
- Positionnement complémentaire revendiqué : conçu pour coexister avec le Vector Storage natif (détail à la demande) plutôt que le remplacer — [GitHub senjinthedragon/Smart-Memory](https://github.com/senjinthedragon/Smart-Memory)

### Ce que VectTauri n'a pas
- **Mémoire inter-chats par personnage** (long-terme + canon + arcs épinglés survivent au changement de chat) : VectTauri est structuré par collection de chat dans les lignes lues. Effort **L** (partage de collections entre chats, invalidation, forks).
- **Perspectives & Secrets épistémiques** + étiquette `[secondhand]` : nouveau tier d'extraction à chaque scène + injection conditionnée au locuteur. Effort **M-L**.
- **State Ledger** par type d'entité (et sa garde-fous : off par défaut sur modèles faibles car ils « remplissent » les champs inconnus) : recoupe l'annexe idée 6 (trackers paresseux) et Story State actuel (une seule note globale). Effort **L**.
- **Continuity Checker + note de réparation one-shot annulable** : 1 appel LLM post-réponse. Effort **M**.
- **Arcs fermés proprement** (résumé de résolution, section resolved, re-open) : VectTauri écrit `open_threads` sans jamais les fermer (constat annexe idée 6). Effort **M** (recouper avec trackers).
- **Canon** synthétisé depuis arcs résolus : équivalent « derived event » de l'annexe idée 8. Effort **M**.
- Descripteurs relationnels pondérés persistants et éditables : VectTauri n'a pas de store relationnel décrit. Effort **M**.
- **Read-only commit/discard** par fenêtre exploitable avant engagement d'une scène risquée : non décrit côté VectTauri. Effort **M**.
- Auto-tune de budgets par tier mesuré sur la demande réelle : VectTauri a des réglages fixes (seats/budgets) dans les lignes lues. Effort **S-M**.

### Ce que VectTauri a en plus
- **Base vectorielle réelle Qdrant** (dense+sparse, RRF serveur) et extraction d'événements structurés avec cause/résultat : Smart Memory repose sur des tiers curatés toujours injectés (budget par défaut 3 750 tokens revendiqué) + embeddings optionnels pour déduplication, et recommande de garder le Vector Storage natif en complément à la demande — [GitHub senjinthedragon/Smart-Memory](https://github.com/senjinthedragon/Smart-Memory)
- **StoryArc** (chaînes d'événements liées traversées au rappel) et **LoreBase/Entity-Lore** : Smart Memory n'a ni sélection sémantique de lorebook ni entrées NPC auto revendiquées (**non vérifié** au-delà du README lu).
- **Ghosting** couplé à l'injection des événements récents ; Smart Memory tronque par budgets de tiers plutôt que par ghosting de messages lus (son résumé glissant couvre le rôle, différemment).
- Agent Mode planificateur de recherches (Qdrant) vs injection toujours-présente de tiers curatés.

### Transposabilité
- Continuity checker one-shot : **M**, le plus autonome (post-réponse, note éphémère, annulation UI).
- Fermeture de fils + resolved/re-open : **M**, greffable sur `open_threads` existants.
- Perspectives épistémiques : **M-L**, extraction par scène déjà bornée, mais l'injection par locuteur en group chat est le coût caché.
- State Ledger : **L**, et seulement avec les garde-fous d'Smart Memory (modèles forts uniquement, champs inconnus interdits).

### Gaps
- Comportement exact de consolidation/déduplication sémantique (seuils) : non vérifié au-delà du README.

---

## 4. SillyTavern natif — Summarize, Vector Storage / Data Bank, World Info

### Takeaway
Le socle intégré : un résumé glissant unique (Summarize), un RAG par chunks sur fichiers et sur messages bruts (Vector Storage/Data Bank/Chat Vectorization), et le moteur World Info à clés (+ matching vectoriel optionnel). VectTauri/VectFox partent précisément de leurs limites (doc officielle : « does not guarantee… improved memory »).

### Cited Findings
- **Summarize** : résumé unique stocké dans les métadonnées du chat au dernier message en contexte ; *Restore Previous* pour rollback ; modes Raw blocking/non-blocking et Classic blocking ; déclenchement par messages ou par mots ; source Main API ou Extras/BART (~1 024 tokens, limites reconnues) ; la doc avertit que les résumés peuvent perdre des détails ou halluciner et conseille une correction manuelle — [doc Summarize](https://docs.sillytavern.app/extensions/summarize/)
- **Chat Vectorization** : vectorise chaque message (chunks de 400 caractères par défaut, frontières paragraphe/ligne/espace ou custom), requête = 2 derniers messages par défaut, seuil de pertinence 25 %, réinjecte les 3 messages les plus pertinents en haut ou en fin de chat (« past events »), les 5 derniers messages jamais déplacés ; avertissement officiel : casse le prompt caching, choix exclusif — [doc Chat Vectorization](https://docs.sillytavern.app/extensions/chat-vectorization/)
- **Vector summarization (expérimental)** : résume les messages avant vectorisation pour améliorer le signal ; la doc martèle que ce n'est PAS un résumé de chat et que ça peut dégrader la recherche — [doc Chat Vectorization](https://docs.sillytavern.app/extensions/chat-vectorization/)
- **Data Bank** : documents (fichier/PDF/HTML/EPUB/web/YouTube/transcripts…) en 3 scopes (global, personnage, chat), découpés en chunks, embeddings via Vectra (JSON dans `/vectors`), fournisseurs nombreux (local Transformers/WebLLM/Ollama/llama.cpp/vLLM, APIs OpenAI/Cohere/Google/Mistral/Nomic/OpenRouter…) ; réglages partagés chunk/overlap/seuil/retrieve — [doc Data Bank](https://docs.sillytavern.app/usage/core-concepts/data-bank/)
- **World Info** : dictionnaire dynamique à clés (plaintext ou regex), filtres optionnels AND/AND NOT, récursion entre entrées, budget Context %/tokens (les constantes d'abord, puis ordre décroissant), effets temporisés (sticky/cooldown/delay), probability trigger %, inclusion groups à choix pondéré/aléatoire, character filters, matching vectoriel optionnel (🔗) qui remplace seulement le test de clés ; sources liées par contexte : global, personnage, persona, chat — [doc World Info](https://docs.sillytavern.app/usage/core-concepts/worldinfo/)
- Extension **Smart Context** native historique : la page de doc la déclare « no longer maintained, not recommended » — [doc Smart Context](https://docs.sillytavern.app/extensions/smart-context/)

### Ce que VectTauri n'a pas
- **RAG de documents externes** (livres, pages web, transcripts) dans le même pipeline : VectTauri couvre le chat et le lorebook (LoreBase), pas l'ingestion Data Bank générique. Effort **M** si réutilisation du backend Standard existant (collections documents séparées).
- **Réinjection de messages bruts verbatim** par similarité (Chat Vectorization déplace les messages originaux) : VectTauri réinjecte des événements extraits, pas les messages sources. Effort **M** (stockage du texte source par événement — partiellement présent via les fenêtres, à vérifier).
- Matching WI vectoriel 🔗 natif sur les entrées : VectTauri passe par LoreBase, mécanisme différent et plus coûteux en appels ; l'avantage natif est le zéro appel supplémentaire. Effort **S** si exposé en fallback.

### Ce que VectTauri a en plus
- Tout le reste de la pile : extraction structurée par fenêtres (0/1/n événements plutôt qu'un résumé qui se dégrade), Qdrant dense+sparse, StoryArc, Ghosting, Agent Mode, LoreBase Jev/LLM, Entity-Lore, Story State/Core Facts.
- La doc Chat Vectorization reconnaît le conflit avec le prompt caching et un seuil fixe de 25 % ; VectTauri revendique au contraire des blocs stables (Summarizer/Core Facts) et un re-rank multi-signal — [doc Chat Vectorization](https://docs.sillytavern.app/extensions/chat-vectorization/)

### Transposabilité
- Collection « documents » Data Bank-like réutilisant le backend vectors : **M**.
- Fallback « réinjecter le message source verbatim » quand un événement matche fort : **M**, utile pour les citations/dialogues exacts que l'extraction perd.

### Gaps
- Détail du matching vectoriel WI (Max Entries, seuils) : documenté dans la page World Info ci-dessus ; métrique de qualité comparative vs LoreBase : non vérifiée indépendamment.

---

## 5. Qvink Memory (SillyTavern-MessageSummarize) — qvink

### Takeaway
L'anti-Summarize natif : un résumé par message, stocké sur le message, jamais réécrit par un LLM ; court-terme rotatif + long-terme **marqué à la main** ; contrôle fin et protection du prompt cache par gel du seuil d'injection.

### Cited Findings
- Chaque message est résumé individuellement ; les résumés sont injectés en short-term (rotation sur les plus récents) et long-term (messages marqués au bouton « brain », au-delà de la limite court-terme) ; extension « pure summarization », **sans embeddings ni RAG** — [README Qvink](https://raw.githubusercontent.com/qvink/SillyTavern-MessageSummarize/master/README.md)
- Motivation explicite contre Summarize natif : résumé global source d'erreurs, dégradation LLM (un mauvais résumé ruine tout), édition sans effet sur le résumé, pas de distinction récent/important — [README Qvink](https://raw.githubusercontent.com/qvink/SillyTavern-MessageSummarize/master/README.md)
- Chaque résumé est attaché à son message : éditer/supprimer le message n'affecte que sa mémoire ; re-résumé au clic, édition directe du texte, affichage coloré sous chaque message (vert = court-terme, bleu = long-terme, rouge = long-terme hors contexte, gris = exclu) — [README Qvink](https://raw.githubusercontent.com/qvink/SillyTavern-MessageSummarize/master/README.md)
- **Prompt-cache protection** : le seuil d'injection peut être gelé pour ne bouger que sur déclencheurs (N messages, N résumés, % de contexte, manuel `/qm-update-injection-threshold`) — [README Qvink](https://raw.githubusercontent.com/qvink/SillyTavern-MessageSummarize/master/README.md)
- Profils de configuration verrouillables par personnage/groupe/chat, profil de connexion séparé pour les résumés, macros `{{qm-short-term-memory}}`/`{{qm-long-term-memory}}`, suppression optionnelle des messages complets après résumé, ~20 slash commands `/qm-*`, interface d'édition en masse — [README Qvink](https://raw.githubusercontent.com/qvink/SillyTavern-MessageSummarize/master/README.md)
- Incompatibilité connue déclarée avec WTracker (retrait de messages) — [README Qvink](https://raw.githubusercontent.com/qvink/SillyTavern-MessageSummarize/master/README.md)

### Ce que VectTauri n'a pas
- **Granularité par message** (résumé/affichage/édition au message près, cohérence automatique edit/delete/swipe limitée au message touché) : VectTauri travaille par fenêtres d'événements. Effort **M** (affichage) à **L** (résumé par message réinjectable).
- **Gel du seuil d'injection** pour stabilité du préfixe cache, avec déclencheurs explicites : VectTauri ne revendique pas d'équivalent dans les lignes lues. Effort **S-M**.
- **Long-terme manuel par message** (brain icon) distinct de l'épinglage d'événement : Core Facts épingle des événements, pas des messages sources. Effort **S** (épingler une fenêtre/message source).

### Ce que VectTauri a en plus
- Rappel sémantique/hybride sur des milliers d'événements (BM25 + dense + re-rank, Qdrant serveur) là où Qvink injecte chronologiquement les résumés récents/marques dans des budgets tokens fixes — un fait ancien non marqué disparaît du contexte chez Qvink.
- StoryArc, LoreBase, Entity-Lore, Ghosting, Agent Mode : absents chez Qvink (**non vérifié** au-delà de son README, qui ne les revendique pas).

### Transposabilité
- Gel de seuil + déclencheurs cache : **S-M**, directement applicable au bloc mémoire/Summarizer.
- Affichage du résumé d'événement sous ses messages sources : **M**, réutilise les liens fenêtre↔messages déjà suivis pour l'auto-sync.

---

## 6. Summaryception — Lodactio/Extension-Summaryception (et fork vadash)

### Takeaway
La pile de résumés récursifs : verbatim récent + Layer 0/1/2… par promotions, delta narratif seul, snippets traçables/régénérables, et un mode « Cache Maximizer » qui ne résume que lorsque le contexte ST déborderait — pensé pour le prompt caching des APIs payantes.

### Cited Findings
- Architecture : tours récents verbatim (10 par défaut), Layer 0 = résumés directs (~3 tours/snippet), promotions de 3 snippets en 1 vers la couche supérieure (couverture ×9, ×27…), profondeur max 5 couches par défaut, **seed promotion sans appel LLM** à l'ouverture d'une nouvelle couche — [README Summaryception](https://raw.githubusercontent.com/Lodactio/Extension-Summaryception/main/README.md)
- Le summarizer reçoit tout le contexte déjà résumé et n'écrit que le **delta narratif** (nouveautés, changements d'état, décisions), d'où des snippets de plus en plus courts ; isolation de la requête de résumé (prompt système propre, sans preset/carte personnage) par défaut — [README Summaryception](https://raw.githubusercontent.com/Lodactio/Extension-Summaryception/main/README.md)
- Chiffres **auteur** : ~7 000 tours en ~14 k tokens avec les défauts, compression annoncée jusqu'à ~1 000:1 en estimation conservatrice ; exemple 3 tours/5 200 tokens → 27 tokens (125:1). Ce sont des calculs de README, pas des mesures indépendantes — [README Summaryception](https://raw.githubusercontent.com/Lodactio/Extension-Summaryception/main/README.md)
- **Snippets traçables** (depuis 6.3) : chaque snippet connaît ses tours sources et ses snippets parents ; régénération individuelle, suppression d'un snippet profond qui « rend » ses sources à la couche inférieure, marquage ⚠️ si les tours sources ont changé, Snippet Browser en arbre, import/export JSON avec sources (portage inter-chats possible) — [README Summaryception](https://raw.githubusercontent.com/Lodactio/Extension-Summaryception/main/README.md)
- **Ghostings non destructifs** via `/hide` natif, messages épinglés jamais masqués, option « Disable Message Hiding » pour compatibilité avec Qvink/MemoryBooks — [README Summaryception](https://raw.githubusercontent.com/Lodactio/Extension-Summaryception/main/README.md)
- **Cache Maximizer** : mesure le vrai prompt via le tokenizer ST vs Context Size − Response Length, résume en rafale seulement quand le tour suivant ne tiendrait plus ; alternatives Every N turns / Token limits ; placements d'injection pensés cache (top of chat history par défaut) — [README Summaryception](https://raw.githubusercontent.com/Lodactio/Extension-Summaryception/main/README.md)
- Robustesse : backoff exponentiel, timeouts, backlog detection à l'ouverture (processus entier / skip / un batch), réparation d'orphelins, presets de prompt (Narrative Fact Extractor, Narrative State, Game State), sources de connexion Default/OpenAI-Compatible/Ollama/Connection Profile — [README Summaryception](https://raw.githubusercontent.com/Lodactio/Extension-Summaryception/main/README.md)
- Fork **vadash** revendiqué : UI refondue, optimisation du taux de cache hit, strip des artefacts CN, remplacement du rôle user par assistant, répétition du bloc mémoire — [issue Tavernary #60](https://github.com/MentallyQuill/Tavernary/issues/60) ; forks communautaires signalés par l'upstream (per-character banks, ingestion lorebook avec file de revue) — [README Summaryception](https://raw.githubusercontent.com/Lodactio/Extension-Summaryception/main/README.md)

### Ce que VectTauri n'a pas
- **Hiérarchie de résumés récursive permanente** couvrant tout l'historique en tokens bornés indépendamment de la recherche : VectTauri retrouve des événements à la demande mais n'a pas de nœud au-dessus de l'événement (annexe idée 7, non implémentée). Effort **L** complet ; le **seed sans LLM** et la **traçabilité sources→snippet→régénération** sont transposables en **S-M** dans ce futur layer.
- **Pacing lié au contexte réel ST** (Cache Maximizer mesuré au tokenizer) : VectTauri déclenche sur fenêtres/retrieval, pas sur « le prompt déborderait ». Effort **M**.
- Régénération/réparation fine après édition/branche avec marquage de péremption ⚠️ par snippet : VectTauri a des mécanismes de relecture, mais pas cette granularité décrite. Effort **M** dans un layer hiérarchique.

### Ce que VectTauri a en plus
- **Recherche** (dense+sparse+BM25, re-rank, Agent Mode, StoryArc) : Summaryception injecte toute la pile résumée sans sélection par pertinence — un détail ancien précis y survit seulement si le delta l'a gardé, et la re-summarisation en couches perd les fins détails (critique de communauté : perte de détails fins par re-résumé malgré backstory quasi illimité — [Reddit r/SillyTavernAI](https://www.reddit.com/r/SillyTavernAI/comments/1wnydne/summaryception_memory_books_etc_whats_the_best/)).
- Événements structurés requêtables (entités, importance, fils) et sélection de lorebook sémantique (LoreBase) : absents chez Summaryception upstream (**non vérifié** au-delà du README ; son fork lorebook-ingestion cité plus haut comblait ce point côté fork).

### Transposabilité
- Si couche saga/chapitres construite (annexe idée 7) : seed promotion **S**, provenance/régénération **M**, pacing Cache Maximizer **M**. Sans cette couche, l'intérêt est faible (récursivité = cœur du système, **XL** en standalone).

---

## 7. Memory Books — aikohanasaki/SillyTavern-MemoryBooks

### Takeaway
La mémoire en lorebook éditable : scènes → arcs → chapitres → … → épopée, trackers « Side Prompts » (relation, inventaire, blessures…), consolidation/compaction, masquage des messages traités. C'est le concurrent le plus « lisible/corrigible » par l'utilisateur.

### Cited Findings
- Transforme des scènes (manuelles ►◄ ou auto) en entrées de lorebook structurées et éditables (événements, décisions, relations, découvertes, promesses, fils non résolus) ; les anciens messages peuvent être masqués du contexte actif — [GitHub MemoryBooks](https://github.com/aikohanasaki/SillyTavern-MemoryBooks)
- Tiers de consolidation : `Scene → Arc → Chapter → Book → Legend → Series → Epic`, construits **depuis les entrées existantes** (pas depuis le chat brut), compaction d'une entrée trop longue — [USER_GUIDE MemoryBooks](https://raw.githubusercontent.com/aikohanasaki/SillyTavern-MemoryBooks/main/USER_GUIDE.md) ; [AI Reference Manual](https://raw.githubusercontent.com/aikohanasaki/SillyTavern-MemoryBooks/main/userguides/1%20Memory_Books_AI_Reference_Manual.md)
- **Side Prompts** : trackers continus maintenus par LLM (statut relationnel, mission, inventaire, blessures, stats, fils non résolus, listes NPC, état du monde) stockés comme entrées — [Start_Here](https://raw.githubusercontent.com/aikohanasaki/SillyTavern-MemoryBooks/main/Start_Here.md)
- Arc Summaries (beta) : centrés sur ce qui a changé dans le temps (développement, buts, tensions, trajectoire émotionnelle), générés depuis les scènes, recommandés avec revue avant engagement — [GitHub MemoryBooks](https://github.com/aikohanasaki/SillyTavern-MemoryBooks)
- Modes de stockage : lorebook lié au chat (défaut), auto-création nommée (`LTM - {{char}} - {{chat}}`), mode manuel multi-chats ; filtre personnages inclusif auto sur les mémoires de groupe quand les locuteurs sont identifiés — [Start_Here](https://raw.githubusercontent.com/aikohanasaki/SillyTavern-MemoryBooks/main/Start_Here.md) ; [USER_GUIDE](https://raw.githubusercontent.com/aikohanasaki/SillyTavern-MemoryBooks/main/USER_GUIDE.md)
- Réponses JSON structurées obligatoires des prompts personnalisés (retirer les instructions JSON casse la lecture), profils par provider/modèle — [Start_Here](https://raw.githubusercontent.com/aikohanasaki/SillyTavern-MemoryBooks/main/Start_Here.md)

### Ce que VectTauri n'a pas
- **Hiérarchie Scene→Epic stockée en lorebook** et consolidation ascendante entre tiers (recoupe annexe idée 7 ; la différence est le support : entrées WI éditables/importables natives plutôt que points Qdrant). Effort **M** si on accepte de publier des résumés dérivés comme entrées WI (Entity-Lore est le précédent interne).
- **Side Prompt trackers génériques configurables par l'utilisateur** (prompt libre par tracker) : Story State est une note unique à prompt fixe dans les lignes lues ; l'annexe idée 6 propose des trackers par sujet. Effort **M-L** (UI de création + prompts libres + injection conditionnelle).
- Sélection de scènes manuelle ►◄ au message près pour forcer une mémoire : VectTauri a le re-read de fenêtres, pas cette UX décrite. Effort **S-M**.

### Ce que VectTauri a en plus
- Recherche hybride dense+sparse et re-rank sur événements fins (granularité événement vs scène), StoryArc en chaînes liées, LoreBase qui choisit les entrées lorebook par pertinence plutôt que par clés WI (le mécanisme d'activation de Memory Books reste celui de ST : clés/constantes/vecteur WI selon réglage — [doc World Info](https://docs.sillytavern.app/usage/core-concepts/worldinfo/)).
- Ghosting automatique des messages lus couplé à l'injection d'événements récents, là où Memory Books masque après création de mémoire de scène.

### Transposabilité
- Publication de résumés dérivés (chapitres) en entrées WI éditables : **M**, forte valeur d'auditabilité utilisateur.
- Trackers Side-Prompt libres : **M-L**, à fusionner avec l'annexe idée 6 plutôt qu'en parallèle de Story State.

---

## 8. CharMemory — bal-spec/sillytavern-character-memory

### Takeaway
Mémoire par personnage inter-chats en **fichiers markdown plats dans le Data Bank**, lue par le Vector Storage natif ; l'investissement est surtout dans l'outillage (viewer d'injection, breakdown tokens, health checks, wizard).

### Cited Findings
- Toutes les 20 messages (configurable), extraction LLM structurée (relations, événements, faits, moments émotionnels) sauvegardée en markdown éditable attaché au personnage ; le Vector Storage natif retrouve les passages pertinents à la génération ; nouveau chat avec le même personnage = souvenirs présents — [README CharMemory](https://raw.githubusercontent.com/bal-spec/sillytavern-character-memory/master/README.md)
- Group chats : un fichier mémoire par membre, extraction en une passe, navigateur Data Bank par personnage — [README CharMemory](https://raw.githubusercontent.com/bal-spec/sillytavern-character-memory/master/README.md)
- **Injection Viewer** temps réel (mémoires injectées par message, entrées lorebook, extension prompts, estimation tokens par source) et **Prompt Breakdown** par catégorie (System, carte, lorebook, Data Bank, exemples, historique) avec barre empilée et conseils — [README CharMemory](https://raw.githubusercontent.com/bal-spec/sillytavern-character-memory/master/README.md)
- Health checks Vector Storage (feu vert/rouge actionnable), Setup Wizard ~2 min (test LLM, contrôle Vector Storage, conversion des fichiers existants), éditeur unifié (undo, find/replace), consolidation de doublons avec preview/undo, batch-extract multi-chats, prompts séparés 1:1/groupe — [README CharMemory](https://raw.githubusercontent.com/bal-spec/sillytavern-character-memory/master/README.md)
- Connexions LLM flexibles (provider dédié, Connection Profile ST, WebLLM local, modèle du chat principal) ; support tactile/mobile avec panneau flottant — [README CharMemory](https://raw.githubusercontent.com/bal-spec/sillytavern-character-memory/master/README.md)

### Ce que VectTauri n'a pas
- **Prompt Breakdown complet** (où part le contexte : carte, WI, Data Bank, exemples, historique) : Last retrieval couvre le bloc mémoire VectTauri, pas tout le prompt ST — **non vérifié** au-delà des lignes lues. Effort **M** (ST expose l'itemization, cf. doc Chat Vectorization).
- **Mémoire inter-chats par personnage en fichiers plats lisibles/git-friendly** : VectTauri stocke en Qdrant/Standard. Effort **L** complet, **M** pour un export markdown par personnage.
- Health-check guidé + wizard de première configuration avec conversion d'existant : effort **S-M** d'UX.

### Ce que VectTauri a en plus
- Extraction événementielle fine par fenêtre avec schéma riche et recherche hybride Qdrant (sparse inclus) ; CharMemory délègue la recherche au Vector Storage natif par chunks de texte, sans BM25/re-rank/StoryArc revendiqués — [doc Data Bank](https://docs.sillytavern.app/usage/core-concepts/data-bank/)
- LoreBase (sélection lorebook par Jev/LLM) et Entity-Lore : absents chez CharMemory (il ne touche pas aux lorebooks par conception) — [README CharMemory](https://raw.githubusercontent.com/bal-spec/sillytavern-character-memory/master/README.md)

### Transposabilité
- Breakdown prompt complet dans Last retrieval : **M**, valeur diagnostic élevée.
- Export inter-chats façon Data Bank : **M** (export) / **L** (import + partage de collection).

---

## 9. ReMemory — InspectorCaracal/SillyTavern-ReMemory

### Takeaway
Le contre-modèle manuel : l'utilisateur décide ce qui mérite mémoire, l'extension écrit l'entrée WI ; rappel « humain » probabiliste et souvenirs « pop-up » qui s'estompent — une philosophie d'oubli délibéré absente ailleurs.

### Cited Findings
- « Convenience, Not Automation » : boutons par message — *Log Message* (copie + mots-clés générés, aucun résumé), *Generate Memory* (résumé + clés depuis le message et `Memory Span` messages de contexte), *End Scene* (résumé depuis la dernière scène + marqueur de fin) — [GitHub ReMemory](https://github.com/InspectorCaracal/SillyTavern-ReMemory)
- Stockage en **world info books** : éditable individuellement, compatibilité maximale avec les features WI natives — [GitHub ReMemory](https://github.com/InspectorCaracal/SillyTavern-ReMemory)
- **Rappel probabiliste** : les mémoires à clés ne s'activent que 50 % du temps par défaut (configurable, simulation du rappel humain) ; copies « pop-up » constantes à 10 % par défaut, avec **fading** optionnel par scène terminée jusqu'à suppression à ≤0 % — [GitHub ReMemory](https://github.com/InspectorCaracal/SillyTavern-ReMemory)
- Réglages : profondeur d'insertion, stickiness (durée « à l'esprit »), préfixe/suffixe, profil de connexion séparé, rate limiting par minute, masquage optionnel des messages résumés ; slash commands `/memory-gen`, `/memory-log`, `/memory-fade`, `/scene-end` — [GitHub ReMemory](https://github.com/InspectorCaracal/SillyTavern-ReMemory)

### Ce que VectTauri n'a pas
- **Trigger probabiliste + pop-up fading** (rappel imparfait assumé) : VectTauri injecte déterministiquement le top-k. Effort **S** (gate aléatoire sur des sièges secondaires + décroissance par scène).
- **Création manuelle one-click au message** (log/generate/end-scene) comme geste de première classe, sans passer par l'extraction auto : effort **S-M**.

### Ce que VectTauri a en plus
- Extraction automatique exhaustive par fenêtres + recherche vectorielle/hybride : là où ReMemory dépend du geste utilisateur et du matching WI à clés, VectTauri retrouve par sens et BM25. ReMemory assume ce coût au nom du contrôle — [GitHub ReMemory](https://github.com/InspectorCaracal/SillyTavern-ReMemory)

### Transposabilité
- Sièges « pop-up » probabilistes en plus du top-k déterministe : **S**, expérimentation bon marché via Last retrieval pour mesurer l'effet.
- Boutons manuels par message adossés à l'API publique : **S-M**.

---

## 10. STARmem — EvaL3n4/SillyTavern-STARmem

### Takeaway
Le concurrent « académique déterministe » : extraction LLM à l'écriture, mais **rappel 100 % déterministe sans LLM ni embeddings** (BM25+ → expansion graphe typé façon MAGMA-lite), traces rejouables exportables, et un registre de drift honnête (contrôles inactifs assumés).

### Cited Findings
- Write path : buffer chaud des réponses assistant (greetings et blocs de raisonnement exclus), consolidation par lots (10 entrées ou 60 s de silence) en faits épisodiques (sujet, tags, métadonnées de cycle de vie), déduplication par sujet + Jaccard ≥ 0,7 (update plutôt qu'insert), arêtes typées `mentions/supports/same_topic/temporal_next`, verrou d'écriture par chat — [README STARmem](https://raw.githubusercontent.com/EvaL3n4/SillyTavern-STARmem/blob/main/README.md)
- Read path en échelle fixe : Tier 0 cache exact (FNV-1a, 200 entrées), Tier 1 cache flou Jaccard ≥0,6, Tier 2 BM25+ (top 3 seulement comme graines), Tier 3 expansion beam sur graphe typé (≤2 hops, beam 5) re-scorée BM25/importance/récence/maturité, Floor récence×importance×maturité ; **aucun appel LLM ni embedding sur le chemin de requête** ; chaque rappel produit exactement une trace (ring buffer 128, export JSONL, onglet Traces du Memory Viewer 5 onglets) — [README STARmem](https://raw.githubusercontent.com/EvaL3n4/SillyTavern-STARmem/blob/main/README.md)
- Scopes : `working` / `episodic` / `persona` ; persona = résumés distillés par sujet via pipeline RAPTOR-like (k-NN embeddings ST Vectors, clustering Leiden, résumés LLM, remplacement atomique), **uniquement sur demande explicite, jamais auto** ; seul endroit où les embeddings sont utilisés — [README STARmem](https://raw.githubusercontent.com/EvaL3n4/SillyTavern-STARmem/blob/main/README.md)
- État entièrement dans `chatMetadata['STARmem']`, aucun fichier sidecar (suit le backup natif du chat) ; contrôles « inertes » documentés (buffer/idle/trace/debug/profil embeddings codés en dur) avec drift register — [README STARmem](https://raw.githubusercontent.com/EvaL3n4/SillyTavern-STARmem/blob/main/README.md)
- Sources revendiquées : ByteRover, AdaMem, MAGMA, RAPTOR adoptés ; A-MEM et Zep/Graphiti évalués et rejetés (trop faibles multi-hop RP / moteur KG surdimensionné à l'échelle chat) — [README STARmem](https://raw.githubusercontent.com/EvaL3n4/SillyTavern-STARmem/blob/main/README.md)

### Ce que VectTauri n'a pas
- **Chemin de rappel sans LLM ni embedding garanti** (utile modèles locaux/faibles : l'annexe souligne déjà que les expansions LLM dégradent avec un 8B) : VectTauri a AgentMode/StoryArc LLM optionnels, mais le chemin normal dense+sparse reste embedding-dépendant ; un mode BM25+graphe pur n'est pas décrit. Effort **M** (réutilise BM25 Standard + liens/entités).
- **Traces rejouables exportables JSONL** par rappel (Last retrieval est une vue, pas décrit comme rejouable/exportable). Effort **S**.
- **Déduplication sujet+Jaccard à l'ingestion** (update vs insert) : l'annexe idée 5 propose l'équivalent vectoriel (« déjà connu » dans le prompt d'extraction) non implémenté. Effort **S-M**.
- Rebuild persona manuel type RAPTOR/Leiden : recoupe annexe idée 8. Effort **L**.

### Ce que VectTauri a en plus
- Recherche dense+sparse Qdrant serveur et re-rank multi-signal (STARmem est volontairement embedding-free au rappel, donc plafonné lexicalement), LoreBase/Entity-Lore/Ghosting, extraction par fenêtres couvrant aussi les messages utilisateur (STARmem bufferise les réponses assistant seulement, cf. README ci-dessus).

### Transposabilité
- Mode « retrieval déterministe zéro-appel » + beam graphe 2 hops : **M**, converge avec annexe idée 1 (PPR) — deux implémentations du même pari, à arbitrer par A/B sur trace.
- Traces JSONL rejouables : **S**.

---

## 11. MVU (MagVarUpdate) & MVU Helper — MagicalAstrogy / KritBlade (tracker, pas mémoire)

### Takeaway
Adjacence complémentaire, pas concurrente : MVU maintient un arbre de variables `stat_data` mis à jour par le LLM via des commandes structurées ; MVU Helper ajoute un moteur de jeu déterministe (code sandboxé) par-dessus. VectTauri désigne lui-même MVU comme l'outil à associer pour l'état temps réel.

### Cited Findings
- MVU est un script basé sur Tavern Helper pour « la maintenance d'état simple basée sur les variables », afin que l'écriture des barres de statut ne consomme plus l'attention du modèle ; documentation complète dans `doc/tutorial.md`, construction par yarn vers `artifact/` — [GitHub MagVarUpdate](https://github.com/MagicalAstrogy/MagVarUpdate)
- MVU Helper « ride on MVU, the stat and state tracking framework a lot of Chinese game cards are built on », nécessite Tavern Helper + ST-Prompt-Template + isolation environnementale — [README mvu-helper](https://raw.githubusercontent.com/KritBlade/mvu-helper/main/README.md)
- Modèle d'exécution : le LLM narrateur ne fait **aucune arithmétique** ; il émet des commandes structurées (`/Intent`) qu'un moteur de logique déterministe (sandbox sans réseau/DOM/storage, allowlist JS) applique aux variables ; dés de D20 réels via `MvuHelper.rollPool()` (random crypto) vérifiés par le moteur — [README mvu-helper](https://raw.githubusercontent.com/KritBlade/mvu-helper/main/README.md)
- Appels LLM PRE (avant réponse) et POST (après) chaînés (« MVU Squad »), plugins GameLogic et EventPacks installables comme des mods, Status Menu Builder drag-and-drop, génération d'images auto en face utilisateur — [README mvu-helper](https://raw.githubusercontent.com/KritBlade/mvu-helper/main/README.md)
- Même auteur que VectFox (KritBlade) : la taxonomie VectFox délègue explicitement la mémoire dynamique n°4 à mvu-helper — [GitHub VectFox](https://github.com/KritBlade/VectFox)

### Ce que VectTauri n'a pas
- **État structuré temps réel typé** (inventaire, stats, positions, timers) maintenu à chaque tour : hors positionnement VectTauri (README l. 99). Effort **L-XL** si interne — déconseillé par ce positionnement même.
- **Moteur de règles déterministe** dans la carte : hors sujet mémoire, mais c'est la différenciation MVU Helper face aux trackers LLM.

### Ce que VectTauri a en plus
- Mémoire narrative longue par événements + recherche hybride : un `stat_data` ne répond pas « qu'est-ce qui s'est passé il y a 800 messages quand X a trahi Y » au-delà de l'état courant.

### Transposabilité
- **Intégration** plutôt qu'implémentation : exposer via l'API publique un lecteur d'événements pour que MVU Helper (ou un tracker) consomme l'historique, et/ou lire `stat_data` comme faits épinglés potentiels. Effort **S-M** d'interface ; **éviter** de dupliquer le tracker (conflit de positionnement et surface de bugs, cf. garde-fous Smart-Memory State Ledger).

---

## 12. RisuAI (voisin hors SillyTavern) — kwaroran/Risuai ; et note KoboldCpp

### Takeaway
RisuAI intègre nativement plusieurs algorithmes mémoire interchangeables (résumé seul, vecteurs seuls, hybride par ratios) là où SillyTavern impose de choisir une extension. Transposable : l'**allocation par ratios** du budget mémoire et l'idée de sièges aléatoires.

### Cited Findings
- Le README annonce « Long-term Memory : HypaMemoryV2/V3 memory compression, SupaMemory for context management » — [GitHub kwaroran/Risuai](https://github.com/kwaroran/Risuai)
- **HypaMemory V3** (PR mergée 2025) : gestion par ratios plutôt que comptes fixes (`memoryTokensRatio`, `recentMemoryRatio`/`similarMemoryRatio`/`randomMemoryRatio`), sélection des parents résumés (pas des chunks individuels), similarité sur les 3 derniers messages, **similarity correction** optionnelle (comparaison brut + version résumée des derniers chats), `preserveOrphanedMemory` (conserver les résumés dont les chats sources ont été supprimés), déclenchement quand les tokens dépassent le contexte — [PR #717 RisuAI](https://github.com/kwaroran/Risuai/pull/717)
- Les systèmes produisent tous une sortie injectée dans le slot `memory` du pipeline d'envoi, configurés globalement et activés par personnage ; Hanurai = vecteurs seuls sans pipeline de résumé — [DeepWiki Memory Systems](https://deepwiki.com/kwaroran/Risuai/5.1-memory-systems) (source secondaire indexant le code, à confirmer au code pour un usage critique)
- Lorebooks RisuAI : entrées activées par clés récentes, budget d'activation documenté par la communauté (800 tokens dans un article 2026 — **non vérifié** en source primaire ici) — [Arcanum RPGs Risu lorebooks](https://arcanumrpgs.com/blog/risuai-lorebook)
- **KoboldCpp** (backend, pas extension ST) : panneau « Memory » = texte toujours injecté en début de prompt (thème/conflit/protagoniste, « un paragraphe ou deux »), Author's Note en fin de prompt, World Info à clés en début ; Context Shifting KV pour longs chats ; TextDB = RAG documentaire de l'UI Lite — [Wiki KoboldCpp](https://github.com/LostRuins/koboldcpp/wiki) ; [doc KoboldCpp Lite](https://koboldcpp.net/docs/features/lite)

### Ce que VectTauri n'a pas
- **Allocation du budget par ratios** (récent/similaires/aléatoire) plutôt que comptes/seats fixes : Effort **S-M** dans l'allocation de sièges existante.
- **Sièges aléatoires délibérés** (`randomMemoryRatio`) pour resurfacer l'oublié : cousin du pop-up ReMemory. Effort **S**.
- **Similarity correction** double comparaison (requête brute vs résumée) : chez VectTauri la requête est le message courant ; comparer aussi sa version « événement-like » coûterait un appel. Effort **M**, valeur incertaine.

### Ce que VectTauri a en plus
- Extraction d'événements structurés nommés (cause/résultat/entités) vs chunks/résumés de segments chez Hypa ; recherche hybride sparse+dense Qdrant vs vecteurs seuls côté Hypa/Hanurai (d'après les sources ci-dessus).

### Transposabilité
- Ratios + siège aléatoire : **S**, testables en A/B via Last retrieval/Compare existants signalés dans l'annexe.

---

## 13. Émergents et adjacents (fiches brèves, sources partielles)

### Memory Layers — SAWA-25/SillyTavern-MemoryLayers
- Extension installable sans plugin serveur, isolation configurable (chat / personnage/groupe / global), récupération transparente (pertinence, importance, récence, fréquence d'accès, épinglage, diversité), **aucun plafond interne de tokens** (seule la fenêtre du modèle borne), comptabilité tokens visible via le tokenizer du modèle actif, ancre d'identité complète (définition personnage entière non tronquée) avant le prompt d'histoire, couche situation avec date/heure locale exacte — [GitHub SAWA-25/SillyTavern-MemoryLayers](https://github.com/SAWA-25/SillyTavern-MemoryLayers)
- Capture en 3 modes : heuristique locale sans API (déclarations « remember this », faits d'identité, préférences, plans, jalons relationnels), LLM structuré post-réponse (≤6 enregistrements), ou manuel seul ; retry d'extraction vide optionnel — [GitHub SAWA-25/SillyTavern-MemoryLayers](https://github.com/SAWA-25/SillyTavern-MemoryLayers)
- **VectTauri n'a pas** : capture heuristique zéro-appel pour modèles très faibles (convergence annexe idée 3), politique « uncapped » assumée, heure locale exacte injectée. Efforts **S** (heure), **S-M** (capture heuristique), **S** (réglage uncapped).
- **VectTauri a en plus** : Qdrant/hybride dense+sparse, StoryArc/LoreBase/Entity-Lore/Ghosting (non revendiqués chez Memory Layers dans les extraits lus — **non vérifié** exhaustivement).

### InlineSummary — Kristyku/InlineSummary
- Sélection d'une plage de messages → résumé LLM ou manuel qui **remplace la plage dans le chat** par un seul message-summary (originaux stockés dans `extra`, restaurables, re-résumables) ; événements émis (`ILS_SummaryAdded`, etc.) pour les autres extensions ; AI-disclaimer « vibe coding » assumé — [GitHub Kristyku/InlineSummary](https://github.com/Kristyku/InlineSummary)
- **VectTauri n'a pas** l'équivalent UX « effondrer une plage en un message chat visible » (son Ghosting est côté prompt, pas un message résumé dans le fil). Effort **M**. Intérêt surtout pour chats courts/manuel ; redondant avec Ghosting+Summarizer sur longs chats.

### Smart Context natif (rappel)
- Déclaré non maintenu et déconseillé par la doc officielle au profit de Vector Storage — [doc Smart Context](https://docs.sillytavern.app/extensions/smart-context/). À ne pas transposer.

---

## Matrice comparative

Légende : ● présent/revendiqué en source · ◐ partiel ou variante · ○ absent · ? non vérifié. « Extraction » = qui produit la mémoire ; les colonnes décrivent l'outil, pas VectTauri (colonne VectTauri = référence).

| Outil | Extraction mémoire | Store | Rappel | Inter-chats / perso | État temps réel | Hiérarchie / rollup | POV / qui-sait-quoi | History-safety (edit/swipe) | UI lecture/édition |
|---|---|---|---|---|---|---|---|---|---|
| **VectTauri** (réf.) | LLM par fenêtres → événements structurés | Qdrant / Standard | dense+sparse BM25, re-rank, AgentMode, StoryArc liens | ○ par chat (dans les lignes lues) | ◐ Story State (note) | ○ (annexe idée 7) | ○ | ◐ re-read/fork (rollback complet ? non vérifié) | Database Browser, Last retrieval |
| VectFox upstream | idem (ancêtre) | Qdrant + plugin serveur | idem + Jev LoreBase | ○ | ○ (délégué mvu-helper) | ○ | ○ | ? | Database Browser, Query Tester |
| ST-BME | LLM 2 étapes objectif+POV → graphe | OPFS/IndexedDB/SQL, par chat | vecteur+lexical+**diffusion graphe**+DPP+multi-intent, LLM rerank opt. | ○ par chat | ◐ nœuds état/règles | ● rollup/compression | ● POV char/user/objectif | ● rollback-rejeu par hash | graphe canvas, cartes rappel |
| Smart-Memory | LLM par tiers (facts/scènes/arcs/profils) | store extension par personnage | toujours-présent par budgets tiers + triggers | ● par personnage (+canon, arcs épinglés) | ● State Ledger + relations | ◐ canon (depuis arcs résolus) | ● Perspectives & Secrets | ◐ consolidations/retraits faits | panneaux par tier, graphe, checker |
| ST natif Summarize | LLM résumé glissant unique | métadonnées chat | toujours injecté | ○ | ○ | ○ | ○ | ◐ restore previous | champ éditable |
| ST natif Vectors/DataBank | chunks texte (400 car. chat) | Vectra JSON | similarité seuil 25 %, shuffle messages | ● scopes global/perso/chat (fichiers) | ○ | ○ | ○ | ○ | stats vectors |
| ST natif World Info | manuel / extensions | lorebooks JSON | clés/regex/récursion/budget, matching vecteur opt. | ● global/perso/persona/chat | ◐ timed effects | ◐ récursion | ◐ character filters | ○ | éditeur WI natif |
| Qvink Memory | LLM par message | sur le message (chat) | chronologique court/long-terme, seuil gelable | ○ par chat/profil | ○ | ○ | ○ | ● lié au message | affichage coloré, édition masse |
| Summaryception | LLM snippets delta récursifs | métadonnées chat (snippets+ sources) | toute la pile injectée (pas de sélection) | ○ (import inter-chat possible) | ◐ preset Game State prompt | ● layers 0-4 + seed | ○ | ● régénération après edit/branche | Snippet Browser arbre, preview |
| Memory Books | LLM scènes depuis plages | lorebook WI | activation WI (clés/constantes) | ◐ lorebook chat/perso/groupe | ● Side Prompts trackers | ● Scene→Epic | ◐ filtre personnages auto | ◐ masquage après mémoire | entrées WI natives |
| CharMemory | LLM toutes 20 msg → markdown | fichiers Data Bank/perso | Vector Storage natif | ● par personnage | ○ | ○ | ○ | ◐ consolidation undo | Injection Viewer, Prompt Breakdown |
| ReMemory | manuel + génération au clic | lorebook WI | clés WI **probabilistes** + pop-up fading | ◐ par livre mémoire | ○ | ○ | ○ | ○ | boutons message, slash |
| STARmem | LLM par lots buffer → faits typés | `chatMetadata` | BM25+ → **beam graphe**, zéro LLM/embeddings, traces JSONL | ○ par chat | ○ | ◐ persona RAPTOR manuel | ○ | ◐ verrou écriture, pas rollback revendiqué | Memory Viewer 5 onglets |
| MVU / MVU Helper | LLM commandes structurées → variables | `stat_data` (variables chat) | toujours injecté (état) / moteur déterministe | ○ par chat (carte) | ● cœur du système | ○ | ○ | ◐ par floor variables (à vérifier) | Status Menu Builder |
| RisuAI HypaV3 | résumés LLM de segments + vecteurs | localforage `hypaVector` | vecteurs, allocation par **ratios** + aléatoire | ◐ par personnage (activation) | ○ | ◐ summaries parents | ○ | ◐ preserveOrphanedMemory | HypaV3Modal bulk |
| Memory Layers (SAWA) | heuristique locale / LLM / manuel | extension (détail ?) | pertinence/importance/récence/fréquence/diversité, uncapped | ● chat/perso-groupe/global | ◐ couche situation | ? | ○ | ? | provenance éditable, accounting |
| InlineSummary | LLM/manuel sur plage choisie | message-summary dans le chat | le message lui-même dans le fil | ○ | ○ | ○ | ○ | ● restore originals | header extensible |

---

## Gaps

- **« Anubis »** : les recherches ne trouvent aucune extension mémoire de ce nom ; Anubis désigne des **modèles LLM** érotiques/RP (Anubis-Pro etc.) utilisés *par* ces extensions — [recherche Reddit/scènes](https://github.com/xenofei/SillyTavern-ScenePulse). Si une extension « Anubis memory » existe sur Discord fermé, elle est **non vérifiée** ici.
- **Extensions repérées mais non approfondies en source primaire** (features non affirmées) : UwU-Memory (résumé auto + RAG annoncés en une ligne) — [github ICSLI/SillyTavern-UwU-Memory](https://github.com/ICSLI/SillyTavern-UwU-Memory) ; MemoryWeaver (patch add/rewrite/remove par chat, vector recall opt-in) — [github khangdh0202](https://github.com/khangdh0202/SillyTavern-MemoryWeaver) ; Dragon Memories Manager (mémoire épisodique par personnage group chat via Presence) — [github TheDartDragon](https://github.com/TheDartDragon/Dragon-Memories-Manager) ; MemPalace (RAG + knowledge graph + wings identité/épisodique/lore) — [github ShinRalexis](https://github.com/ShinRalexis/Silly-Tavern-MemPalace-Extension) ; st-qdrant-memory — cité comme similaire à InlineSummary, **non vérifié** — [relatedrepos](https://relatedrepos.com/gh/Kristyku/InlineSummary) ; Arkhon-Memory-ST (pont mémoire local pip) — [Reddit r/SillyTavernAI](https://www.reddit.com/r/SillyTavernAI/comments/1me1i6e/release_arkhonmemoryst_local_persistent_memory/). Chacune mériterait une fiche si le rapport la priorise.
- **Discord/Reddit 2026** : les comparatifs communautaires (ex. Reddit « Summaryception vs Memory Books ») confirment le paysage et les arbitrages d'usage (Qvink = contrôle, Summaryception = très longs chats API payante, Memory Books = lisible/éditable, VectFox = vectoriel lourd) — [Reddit](https://www.reddit.com/r/SillyTavernAI/comments/1wnydne/summaryception_memory_books_etc_whats_the_best/) ; les chiffres de stars/compression y sont datés et variables, non repris comme faits ici.
- **VectTauri côté code** : les « n'a pas » fondés sur README l. 40-130 + annexe ; une absence dans le README ne prouve pas l'absence dans `src/` (cas possibles : rollback complet, persistance Last retrieval). À confirmer par grep avant de transformer un ○ de la matrice en chantier.
- **Licences** : plusieurs dépôts en AGPL-3.0 (VectFox, ST-BME, Smart-Memory, Summaryception, ReMemory, CharMemory) vs Apache-2.0 (STARmem) et MIT (MVU) — transposition d'idées ≠ réutilisation de code ; vérifier avant tout portage de code tiers.

## Inférence transversale (synthèse pour le rapport)

Le champ 2024-2026 converge sur quatre chantiers que VectTauri n'a pas encore : (1) **hiérarchie permanente** (Summaryception layers, Memory Books tiers, ST-BME rollup — l'annexe idée 7 est la version VectTauri) ; (2) **graphe au rappel sans LLM** (ST-BME diffusion, STARmem beam — annexe idée 1) ; (3) **connaissance située** (POV Smart-Memory/ST-BME, `[secondhand]`, State Ledger — annexe idée 6) ; (4) **sécurité d'historique** (ST-BME rollback-rejeu, Summaryception régénération sourcée, Qvink attache au message). L'avantage différenciant durable de VectTauri dans ce paysage reste la combinaison **événements structurés + Qdrant dense/sparse serveur + StoryArc + LoreBase sémantique**, qu'aucun concurrent lu ne réunit ; ses angles morts sont la mémoire inter-chats par personnage (CharMemory/Smart-Memory/Memory Layers) et l'absence de mode dégradé zéro-appel (STARmem), deux chantiers à effort très différent (**S** pour le second, **L** pour le premier).
