# Budget mémoire selon la scène (design)

**Statut :** approuvé dans la conversation du 2026-12-13 (« fait a et b », puis « fait ce qui est mieux » : la conception et les chiffres sont laissés à Claude). Pas encore testé en partie réelle par l’utilisateur : les chiffres ci-dessous sont des valeurs de départ, à régler à l’usage.
**Taille :** projet, en deux lots testables l’un après l’autre (A puis B), dans un même plan.

## Intention

Aujourd’hui la mémoire injectée vise une part fixe du contexte (budget partagé 15 %, budget adaptatif 8 % plafonné à 3 500 tokens), quelle que soit la scène et quelle que soit la place que le preset, la fiche et le persona prennent déjà. L’utilisateur veut que la mémoire prenne **plus de place quand la scène a besoin du passé** (un fil rappelé, un personnage qui revient, un nouveau lieu) et **moins quand la scène se suffit à elle-même**, sans jamais grignoter l’historique récent dont le modèle a le plus besoin.

Exemple de référence : contexte de 64k. SillyTavern place les blocs d’extension puis coupe les plus vieux messages pour que tout tienne : une mémoire trop grosse ne déborde pas, elle **remplace l’historique récent**. C’est l’échange à éviter.

## Objectifs

1. **A — Profil de scène** : à chaque réponse, un calcul sans appel LLM classe la scène et donne un facteur qui module le budget mémoire.
2. **B — Répartition entre blocs** : le budget mémoire est découpé en parts par bloc (événements retrouvés, résumé récent, Core Facts, Story State, Lore) selon le profil.
3. **Place réellement libre** : le budget part de ce qui reste une fois la partie fixe du prompt comptée, avec une part garantie à l’historique.
4. **Visible** : l’onglet Context des Diagnostics montre le profil, ses raisons, le facteur, le budget et la part de chaque bloc pour la dernière réponse.

## Non-objectifs

- Aucun appel LLM pour juger la scène (latence et coût à chaque message ; écarté, approche C).
- Ne change pas ce que chaque bloc **choisit** (recherche, picks LoreBase, épingles) : seulement **combien** il peut envoyer.
- Pas de tokeniseur réel : on garde l’estimation existante de 3 octets UTF-8 par token (`context-report.js`, `eventbase-memory-block.js`).
- Pas de diversité/MMR ni d’ordonnancement « lost in the middle » (pistes de l’audit, hors périmètre).

## Anti-objectifs (échec même si ça « marche »)

- Un bloc qui dépasse le réglage de l’utilisateur : une part **plafonne**, elle n’agrandit jamais (budget Lore, limite du résumé, coupure Story State, nombre d’épingles restent des maximums).
- Un comportement changé pour qui n’active rien : les deux interrupteurs sont **désactivés par défaut** ; éteints, le code suit exactement le chemin d’aujourd’hui.
- Une réponse qui casse parce que le calcul échoue : toute erreur du calcul retombe sur le budget d’aujourd’hui et se journalise, jamais d’exception remontée à l’intercepteur.
- Un rappel ou un événement épinglé coupé au point de devenir faux : on retire des éléments entiers (événements, épingles, lignes), jamais un milieu de phrase.

## Contraintes (lues dans le code)

- **Ordre d’exécution** (`src/index.js` `vecttauri_rearrangeChat`) : LoreBase démarre en parallèle de la recherche EventBase dès l’entrée de l’intercepteur ; le résumé récent, les Core Facts et Story State partent après la recherche, en parallèle (`eventbase-reply.js`) ; le budget partagé finalise les événements retrouvés **en dernier** (`finalize`, `eventbase-workflow.js`). Le profil de scène et les parts doivent donc être calculés **avant** `prepareLoreBesideRetrieval`, de façon synchrone, à partir du chat et des index en mémoire.
- **Contexte** : `contextSize` reçu par l’intercepteur est déjà la place d’entrée (réserve de réponse retirée).
- **Mesure de la partie fixe** : seule la réponse précédente la donne, via le détail que SillyTavern garde (`itemizedPrompts`, lu par `context-report.js`). Le rapport est global et vidé au changement de chat (`CHAT_CHANGED` → `clearContextReport`), donc il ne porte que sur le chat ouvert.
- **Points de réglage existants**, chacun lu à un seul endroit par réponse :
  - Lore : `loreBudgetOf(settings.lorebase_lore_budget_tokens)` dans `askForReplyLore` (`lorebase-reply.js`), borné à [`LORE_BUDGET_MIN`, `LORE_BUDGET_MAX`].
  - Résumé récent : `settings.summarizer_injection_max_chars` dans `buildSummarizerInjection`.
  - Story State : `cfg.maxChars` (borné 300–8000) dans `runStoryStateInjection`, coupé à la ligne par `truncateAtLine`.
  - Core Facts : `formatCoreFactsBlock` met toutes les épingles, sans limite de taille.
  - Événements retrouvés : `formatRetrievedMemories` (`eventbase-memory-block.js`), budget partagé via `shared.usedBytes`.
- Les signaux de scène déjà disponibles sans appel : index des personnages connus (`knownCharacterNames`), fils ouverts (`ThreadIndex`), détection de date (`eventbase-scene-recall.js`), `holdsName`, fusions d’entités StoryArc.

## Approches considérées

| | Approche | Compromis | Décision |
|---|---|---|---|
| A | Facteur de scène appliqué aux budgets existants, signaux gratuits | Peu de code, déterministe, testable ; ne bouge que les événements retrouvés | **Retenue (lot 1)** |
| B | Allocateur : le profil répartit le budget entre tous les blocs | Plus puissant ; touche Lore, résumé, Core Facts, Story State | **Retenue (lot 2), branchée sur A** |
| C | Un appel LLM classe la scène | Latence et coût à chaque message, gain incertain | Écartée |

L’utilisateur a choisi A **et** B ; B consomme le profil produit par A.

## Conception

### 1. Budget mémoire de base (place réellement libre)

```
fixe        = partie fixe mesurée sur la réponse précédente du chat (voir ci-dessous), sinon inconnue
libre       = contextSize − fixe
base        = fixe connue ? min(0,15 × contextSize, 0,40 × libre) : 0,15 × contextSize
```

- **Partie fixe** = total du prompt − historique de conversation − blocs mémoire VectTauri de la réponse précédente, quand le rapport donne un total et un historique hôtes (`oaiTotalTokens`, `oaiConversationTokens`). Sinon (API texte, pas de rapport, première réponse du chat) : inconnue, et la base reste 15 % du contexte comme aujourd’hui.
  - Les blocs mémoire sont retirés seulement s’ils ne sont pas déjà comptés dans l’historique (blocs injectés dans le chat à une profondeur) — **au constructeur** de vérifier comment SillyTavern les compte selon `settings.position` ; en cas de doute, ne pas les soustraire (estimation prudente : partie fixe plus grande, budget plus petit).
- Les 60 % restants de la place libre sont la part **garantie à l’historique**.
- 40 % et 15 % sont des constantes nommées dans le module, pas des réglages UI (choix de Claude ; à exposer plus tard si l’usage le demande).

Exemples à 64k : partie fixe 30k → libre 34k → 40 % = 13,6k, 15 % = 9,8k → **9,8k**. Partie fixe 50k → libre 14k → **5,6k**, l’historique garde 8,4k.

### 2. A — Profil de scène

Calculé une fois par réponse, au début de l’intercepteur, sur les messages du chat ouvert (`storyMessages()`) et les index de la collection en usage.

| Signal | Détection | Effet |
|---|---|---|
| **Rappel** | Le dernier message du joueur contient une date `AAAA-MM-JJ` unique, ou le libellé d’un fil ouvert connu (même règle de correspondance que `eventbase-scene-recall.js`) | +0,25 |
| **Retour** | Un personnage connu (`knownCharacterNames`, fusions résolues, personas exclus) est nommé dans les 2 derniers messages alors qu’il n’a ni parlé ni été nommé dans les 20 messages précédents | +0,25 |
| **Nouveau lieu** | Le dernier message nomme un lieu connu des événements stockés, absent des lieux du dernier événement enregistré de la collection | +0,25 |
| **Continuité** | Aucun des trois signaux | facteur fixé à 0,6 |
| **Pertinence forte** (après recherche) | Le meilleur score final des événements retrouvés dépasse 0,75 | +0,25, appliqué seulement à la part des événements retrouvés |

- `facteur = continuité ? 0,6 : 1 + 0,25 × signaux`, borné à [0,5 ; 1,5].
- **Budget mémoire = base × facteur.**
- Profil dominant pour B : Rappel ou Retour → `rappel` ; sinon Nouveau lieu → `lieu` ; sinon `continuité`.
- Nouveau besoin d’index : les **lieux connus** (union des `locations` des événements), maintenus comme les noms de personnages dans `eventbase-subject-index.js` (même cycle add/forget/listing). Le « dernier événement enregistré » = l’événement de plus grande `source_window_end` vérifié sur la branche courante.

### 3. B — Répartition entre blocs

Parts du budget mémoire par profil :

| Profil | Événements retrouvés | Résumé récent | Core Facts | Story State | Lore |
|---|---|---|---|---|---|
| `rappel` | 45 % | 10 % | 15 % | 10 % | 20 % |
| `continuité` | 20 % | 35 % | 15 % | 15 % | 15 % |
| `lieu` | 30 % | 15 % | 10 % | 10 % | 35 % |

Règles :

- Chaque part devient un **plafond pour cette réponse** : `min(réglage utilisateur, part)`. Elle n’agrandit jamais un bloc.
  - Lore : plafond en tokens. Si la part tombe sous `LORE_BUDGET_MIN`, on applique la part réelle (pas de remontée au minimum du curseur) — LoreBase envoie alors moins d’entrées, voire aucune.
  - Résumé récent : plafond en caractères (part × 3 octets ≈ caractères ; on prend les octets pour rester homogène).
  - Story State : coupé à la ligne à la part (sans le plancher de 300 du réglage).
  - Core Facts : épingles retirées de la moins prioritaire à la plus prioritaire (ordre de présentation existant) jusqu’à tenir ; au moins une épingle si elle tient seule, sinon aucune.
- Un bloc désactivé ou qui n’utilise pas sa part la **rend** : les événements retrouvés, calculés en dernier, prennent tout le budget restant (`budget − octets réellement injectés par les autres blocs`), ce que le budget partagé fait déjà via `finalize` et `usedBytes`.
- B impose le comportement du budget partagé (déduplication avec le résumé et les épingles, finalisation en dernier), même si l’interrupteur du budget partagé est éteint.
- StoryArc (format en chaîne) ne passe pas par `finalize` aujourd’hui : avec B, il garde son plafond actuel et sa part est rendue aux autres blocs. **Au constructeur** de confirmer ; ne pas étendre StoryArc dans ce projet.

### 4. Réglages

Page ChatHistory, options avancées, à côté des budgets existants :

- **Budget selon la scène** (`eventbase_scene_budget`, défaut `false`) — active la base « place libre » et le facteur A. Multiplie le budget partagé ou adaptatif s’il est actif ; sinon prend le budget adaptatif comme mode de rognage des événements, avec la base ci-dessus.
- **Répartir entre les blocs** (`eventbase_block_allocation`, défaut `false`) — active B. Grisé tant que le premier est éteint.

Les deux éteints : aucun calcul, chemin d’aujourd’hui à l’identique.

### 5. Visibilité (Diagnostics → Context)

Nouvelle carte « Budget de la dernière réponse » : profil, signaux détectés avec leur raison (« Retour : Mira, absente depuis 34 messages »), facteur, partie fixe mesurée ou « inconnue », place libre, budget mémoire, et pour chaque bloc sa part et ce qu’il a réellement envoyé. Le profil est rangé avec le ticket du rapport de contexte existant (`startContextReport` / `recordMemoryBlocks`), sans nouveau cycle de vie.

### 6. Où ça s’insère (indicatif)

- Nouveau module pur `src/shared/scene-budget-core.js` : base, profil, facteur, parts. Testable sans hôte.
- Une petite couche qui lit chat, index et rapport, appelée dans `vecttauri_rearrangeChat` avant `prepareLoreBesideRetrieval`, et transmet un **plan de budget** aux blocs.
- Transmission : l’intercepteur donne aux étapes de la réponse une **copie** des réglages avec les plafonds appliqués (`lorebase_lore_budget_tokens`, `summarizer_injection_max_chars`, plafond Story State, plafond Core Facts) plutôt que de faire passer un nouveau paramètre partout. **Au constructeur** de vérifier qu’aucune étape de la réponse n’écrit dans `settings` (sinon passer le plan explicitement) et de gérer les bornes que `loreBudgetOf` et `resolveStoryStateConfig` appliquent.
- `formatRetrievedMemories` : remplacer les 15 % / 8 % codés en dur par le budget du plan quand il existe.

## Ce que l’utilisateur a décidé

- Faire A et B (« fait a et b »).
- Tenir compte de la place prise par le preset, la fiche, l’historique (« faut prendre en compte, le preset, le chat history »).
- Le reste est laissé à Claude (« fait ce qui est mieux »).

## Choix de Claude (à relire)

- Seuils et parts ci-dessus (0,15 / 0,40 / ±0,25 / 0,6 / 0,75 / 20 messages / tableau des parts) : valeurs de départ, constantes nommées, non exposées dans l’UI.
- Interrupteurs désactivés par défaut.
- Partie fixe mesurée sur la réponse précédente du même chat ; repli sur 15 % sans mesure.
- Pertinence forte n’agit que sur la part des événements retrouvés (connue seulement après la recherche).
- StoryArc hors de la répartition.

## Laissé au constructeur

- Comptage exact des blocs mémoire dans l’historique selon leur position d’injection.
- Échelle réelle de `_finalScore` après rerank : le seuil « pertinence forte » de 0,75 suppose un score entre 0 et 1 ; le recaler (ou utiliser le score de similarité brut) si l’échelle diffère.
- Forme du plan transmis (copie de réglages ou paramètre) selon ce que le code permet sans écriture dans `settings`.
- Tests : module pur couvert par des cas chiffrés (64k / preset 30k / 50k, chaque profil, bornes), un test d’intégration par bloc plafonné, et la non-régression interrupteurs éteints.
