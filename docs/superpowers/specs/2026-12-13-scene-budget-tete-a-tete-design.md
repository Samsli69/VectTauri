# Budget selon la scène — profil « tête-à-tête »

Complète `2026-12-13-scene-memory-budget-design.md` (déjà livré).

## Intention

Pendant un dialogue intime, la réponse doit recevoir davantage de souvenirs sur la relation entre les deux
personnages qui se parlent : promesses, disputes, aveux, trahisons, ce qu'ils ont vécu ensemble. Aujourd'hui le
profil de scène ne change que la place donnée à chaque bloc, jamais quels souvenirs sont choisis.

## Décisions (approuvées)

- **« Dialogue intime » = tout tête-à-tête** (approche A) : détecté en comptant qui parle, sans juger le ton.
- **Détection** (révisée à l'exécution, choix de l'utilisateur) : dans les 6 derniers messages du récit (hors messages
  système), au moins un message du joueur et exactement un personnage connu de la mémoire (hors personas du joueur)
  qui parle ou est nommé dans le texte. Le joueur = le nom de son dernier message. Compter les seuls locuteurs aurait
  vu un tête-à-tête à presque chaque tour d'un chat à une carte, narrateur compris.
- **Priorité** : un rappel (date ou fil) ou un retour de personnage garde le profil `recall` ; un nouveau lieu garde
  `place`. Le tête-à-tête ne prend le profil que s'il est le seul signal, mais il compte comme un signal pour le
  facteur (+0,25 comme les autres).
- **Profil `dialogue`**, facteur ×1,25 seul. Parts : souvenirs 0,40 · résumé 0,20 · épingles 0,15 · Story State 0,15
  · lore 0,10.
- **Tri des souvenirs** (quel que soit le profil retenu, dès que le tête-à-tête est détecté) : un événement dont
  `characters` nomme les deux personnages gagne +0,10 au score final ; +0,20 s'il est en plus de type
  `relationship_change`, `promise_or_oath`, `betrayal`, `revelation` ou `dialogue_significant`. Même forme additive
  que le bonus d'ancrage (`eventbase_anchor_boost`, 0,20 par défaut). Noms comparés sans casse, fusions StoryArc
  appliquées.
- **Raison affichée** dans Diagnostics : `Tête-à-tête: Ray and Mira` (l'interface est en anglais : « One-on-one: Ray
  and Mira »).
- **Aucun nouvel interrupteur** : tout reste derrière `eventbase_scene_budget`. Éteint, rien ne change.

## Approches considérées

- **A. Tête-à-tête par le compte des locuteurs** — retenue : fiable, gratuit, indépendant de la langue.
- B. Ton émotionnel par liste de mots — fragile, à refaire par langue.
- C. Ton émotionnel par appel au modèle — lent et payant à chaque réponse.
- Budget seul, sans bonus de tri — écarté : plus de place ne garantit pas des souvenirs relationnels.

## Non-objectifs

- Pas de jugement du ton (romance, colère…).
- Pas de détection dans les chats de groupe à plusieurs personnages actifs (plus d'un autre locuteur = pas de
  tête-à-tête).
- StoryArc (format en chaîne) reste hors du tri.

## Laissé au constructeur

- Où le bonus s'ajoute dans le score (les deux chemins de `eventbase-retrieval.js`, comme le bonus d'ancrage) et comment
  la paire voyage jusque-là (dans `_sceneBudget`).
- Le nom exact des constantes.
