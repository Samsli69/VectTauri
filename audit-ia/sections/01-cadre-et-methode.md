# 1. Cadre, périmètre et méthode

## 1.1 Pourquoi cet audit

VectTauri n'est pas un simple « plugin de recherche vectorielle » : c'est une couche de mémoire et de contexte pour jeu de rôle qui combine plusieurs techniques d'intelligence artificielle et de recherche d'information. Pour comprendre ce que le projet fait réellement, il ne suffit pas de lister les appels à un modèle. Il faut répondre à quatre questions distinctes :

1. **Quels concepts d'IA sont utilisés, et pour quoi faire ?** (embeddings, recherche vectorielle, BM25, fusion hybride, reclassement, extraction structurée par LLM, planification de requêtes, jugement par LLM, etc.)
2. **Quand et dans quel ordre ces traitements s'exécutent-ils ?** Avant, pendant et après une réponse ; lors de la vectorisation d'un chat ; au démarrage ; après suppression d'un message.
3. **Que fait chaque fonctionnalité, avec quelles données, quels appels payants et quelles limites ?**
4. **Le dispositif tient-il ses promesses ?** Le code, les tests et la documentation disent-ils la même chose ? Quels sont les points forts, les dépendances, les risques et les zones non vérifiées ?

Ce rapport est un **audit fonctionnel et technique de la couche IA**. Il n'est ni un audit de sécurité offensif, ni un banc de qualité des modèles, ni un audit juridique. Il vise à être lisible par un lecteur non spécialiste tout en restant traçable jusqu'au code.

## 1.2 Objet audité et instantané

| Élément | Valeur constatée |
|---|---|
| Dépôt | `VectTauri` (adaptation de VectFox à TauriTavern) |
| Chemin audité | `/home/sam/Documents/VectTauri` |
| Commit de référence | `301c129eba4b7ec2678a8035170ed4ab19150fa3` |
| Date du commit | 2027-01-01 23:38:32 +01:00 |
| Date de l'audit | 2027-01-02 |
| Version déclarée | `2.0.0` (`manifest.json`, `package.json`) |
| Nature du livrable | Extension TauriTavern / SillyTavern, pas application autonome |
| Point d'entrée | `index.js` → `src/index.js` |
| Licence | AGPL-3.0-only |
| Environnement d'exécution des tests | Node `v26.15.1`, npm `11.21.3`, Linux, dépôt local sans `ST_ROOT` |
| Date/heure de l'audit | 2 janvier 2027 (tests exécutés à partir de 19:03, heure de Paris) |

Le point d'entrée racine est volontairement mince : il importe `src/index.js` (dont l'exécution enregistre l'extension) et réexporte `onUpdate` (`index.js:1-4`). Le manifeste déclare l'intercepteur de génération `vecttauri_rearrangeChat` (`manifest.json`), qui constitue le cœur du branchement « avant réponse ».

**Volumétrie du code au moment de l'audit** (mesures effectuées sur le checkout) :

| Périmètre | Fichiers JS | Remarque |
|---|---:|---|
| `src/features/` | 326 | 20 domaines fonctionnels |
| `src/shared/` | 79 | logique partagée et contrats |
| `src/sillytavern/` | 26 | adaptateurs vers l'hôte |
| `src/app/` | 13 | démarrage et migrations |
| `src/vendor/` | 4 | bibliothèques embarquées |
| `src/index.js` | 1 | point d'entrée |
| `src/` (total) | 449 | 107 279 lignes hors `src/vendor/` |
| `tests/` | 417 fichiers JS (dont 412 tests) | 117 909 lignes au total, dont 114 875 pour les 412 tests |

Les 20 domaines de `src/features/` sont : `agent-tools`, `collections`, `database-browser`, `diagnostics`, `embedding`, `entity-lore`, `eventbase`, `keyword-search`, `living-lore`, `llm-provider`, `lorebase`, `public-api`, `recall-lab`, `recap`, `reply-lore`, `settings-panel`, `slash-commands`, `text-cleaning`, `vector-backend`, `vecttauri`. Le dossier `src/app/` ajoute les migrations de réglages ; `src/shared/` porte les budgets, constantes, nettoyage, formats et contrats partagés.

**Vérifications exécutées pour cet audit** :

| Contrôle | Résultat | Portée |
|---|---|---|
| `npm test` (ESLint, knip ×2, jscpd, graphe d'imports, signal de profil, Vitest) | **Réussi**, code de sortie 0 | 411 fichiers de tests réussis, 1 ignoré ; **7 719 tests réussis, 6 ignorés** ; 2 avertissements ESLint, 0 erreur |
| `npm test` — contrôles hôtes | **Ignorés** | `check:host-imports` et `check:profile-request-signal` exigent un checkout SillyTavern (`ST_ROOT`), absent de ce poste |
| `npm run test:coverage` | **Réussi**, code de sortie 0 | Lignes 90,13 %, branches 83,62 %, fonctions 93,15 %, instructions 89,07 % ; 48 planchers critiques tenus ; 10 modules UI/mountless signalés hors seuil |
| Lecture statique et croisement documentaire | Réalisés | Toutes les sections du rapport |
| Appels réels à un fournisseur LLM / Qdrant | **Non réalisés** | Les tests utilisent des hôtes simulés ; cet audit ne mesure ni latence réelle, ni facture, ni qualité de génération |

Le journal complet de la suite est conservé dans `audit-ia/evidence/npm-test.log`. Le relevé de couverture est dans `audit-ia/evidence/npm-test-coverage.log`.

> **Limite importante.** Un test vert prouve qu'un comportement correspond à ce que les auteurs ont spécifié et simulé ; il ne prouve pas la qualité littéraire des souvenirs, la pertinence des événements extraits sur une vraie campagne, ni la compatibilité avec chaque version de TauriTavern. Les mesures de qualité existantes (Recall Lab, banc LoreBase) sont documentées dans le dépôt, mais elles n'ont pas été rejouées avec de vrais modèles pendant cet audit.

## 1.3 Périmètre inclus et exclus

**Inclus** :

- les 20 domaines fonctionnels et leurs interactions ;
- les appels à des modèles externes ou locaux : extraction EventBase, Agent Mode, StoryArc, Story State, LoreBase, Jev, Entity-Lore, Living Lore, juges d'évaluation ;
- les traitements de recherche : embeddings, similarité, recherche vectorielle, BM25, hybridation, RRF, reclassement ;
- l'injection dans le prompt, les budgets de tokens, le ghosting, le cache, les délais, les reprises et les replis ;
- les données, leur cycle de vie, leur suppression et leur portée (chat, personnage, compte) ;
- l'évaluation (Recall Lab, banc LoreBase), les diagnostics, l'API publique et les outils agent ;
- la sécurité des clés et la confidentialité des données envoyées aux fournisseurs ;
- la véracité de la documentation sur les points structurants.

**Exclus** :

- le code interne de TauriTavern, de SillyTavern, de Qdrant et des fournisseurs LLM ;
- l'entraînement, le fine-tuning ou la quantification de modèles — VectTauri n'en fait pas : il consomme des modèles via des API et des fournisseurs d'embeddings ;
- l'audit de sécurité complet (injection de prompt, contournement d'autorisations, test d'intrusion) ;
- les tests de charge à grande échelle et les campagnes de mesure avec de vrais utilisateurs ;
- les fonctionnalités retirées ou historiques, sauf lorsqu'elles éclairent une migration ou une limite actuelle.

## 1.4 Ce que « concept d'IA » recouvre dans ce rapport

Trois familles sont distinguées, car elles n'ont ni le même coût ni les mêmes risques :

1. **Les modèles de langage (LLM)** : ils lisent un texte et produisent une sortie. Ils servent ici à extraire des événements et des mises à jour, planifier des recherches, router une question vers un fil narratif, choisir des entrées de lorebook, écrire ou corriger une entrée, résumer la situation, ou encore proposer des annotations d'évaluation. Chaque appel est payant (ou coûteux en temps local) et peut échouer.
2. **Les représentations vectorielles et la recherche** : un modèle d'embedding transforme un texte en vecteur ; la similarité entre vecteurs permet de retrouver une scène par le sens, tandis que BM25 retrouve les mots exacts. La combinaison des deux signaux, leur fusion et le reclassement sont au cœur de la qualité de rappel. Ce sont des techniques de recherche d'information et d'apprentissage représentationnel, pas des « agents ».
3. **Les motifs d'ingénierie autour de l'IA** : décomposition d'une requête (Agent Mode), sélection d'un chemin (StoryArc), « LLM-as-a-judge » pour le banc LoreBase, repli sur des heuristiques, budget de contexte, caches, files d'attente, disjoncteurs, délais et télémétrie. Ces motifs déterminent autant l'expérience que le modèle choisi.

Le rapport signale les cas où un mécanisme souvent associé à l'IA est en réalité **déterministe** : par exemple, les suggestions de fusion de noms de StoryArc sont un simple rapprochement de parties de noms, sans LLM ; le nettoyage de texte est fondé sur des expressions régulières ; le re-rank final par défaut est une formule pondérée calculée localement. Inversement, des composants non génératifs comme BM25 ou RRF sont traités comme des concepts IA au sens large, car ils conditionnent ce que le modèle reçoit.

**Ce que VectTauri ne fait pas avec l'IA** : il n'entraîne pas de modèle, ne modifie pas les poids, ne fait pas de génération d'images et ne construit pas de graphe de connaissances par apprentissage. Les vecteurs et les liens narratifs sont produits ou écrits à partir de modèles, mais stockés et exploitérés par du code classique.

## 1.5 Démarche et contrôle croisé

L'audit a été mené en plusieurs passes :

1. **Cadrage et cartographie** : lecture du manifeste, du point d'entrée, des scripts, du README et des documentations de fonctionnalités ; inventaire des domaines ; fixation du commit.
2. **Audits spécialisés en parallèle** : extraction EventBase ; récupération, injection et Agent Mode ; embeddings, backend vectoriel et couche LLM ; lore et narration ; exploitation, évaluation, sécurité et interfaces. Chaque agent a lu le code source et cité des lignes précises.
3. **Modélisation** : diagrammes C4, cas d'utilisation, séquences, MCD et MLD Merise, reconstruits à partir des structures de données réellement écrites.
4. **Vérification contradictoire** : un relecteur distinct reprend les affirmations critiques, contrôle les sources et signale les écarts. La matrice de vérification figure en section 12.
5. **Intégration et contrôle final** : le lead harmonise les sections, supprime les doublons, vérifie les renvois et produit le rapport principal.

La règle appliquée est simple : **le code d'exécution prime sur la documentation**. Le README est très détaillé et souvent fiable, mais il peut décrire un comportement prévu, un réglage avancé ou une version antérieure. Chaque affirmation structurante est donc adossée à un fichier et, autant que possible, à des lignes. Les tests sont utilisés comme seconde source, jamais comme preuve suffisante d'une intention.

Trois statuts sont utilisés dans les fiches et la matrice :

- **Confirmé** : le comportement est lisible dans le code et, si disponible, couvert par un test ciblé ;
- **À nuancer** : le code confirme une partie de l'affirmation, mais la formulation du README ou de la documentation est plus large que la réalité ;
- **Écart** : la documentation ou une interface promet un comportement que le code ne réalise pas dans les conditions décrites ;
- **Non vérifié** : une vérification exigerait un fournisseur réel, une version précise de l'hôte ou une mesure que cet audit n'a pas faite.

## 1.6 Conventions de lecture des références

- `src/...:L12-L34` désigne un fichier et une plage de lignes du checkout audité. Les numéros peuvent se décaler après modification du dépôt ; la date et le commit servent de référence.
- Les noms de réglages sont ceux du stockage (`extension_settings.vecttauri`), pas nécessairement les libellés de l'interface. Exemple : `eventbase_rerank_w_cosine`.
- « Standard » désigne le backend vectoriel intégré à VectTauri/hôte, « Qdrant » le backend Qdrant direct, et « Similharity » le shim HTTP intégré au WebView. Les trois chemins de recherche sont notés A1, A2 et A3, comme dans le projet.
- Un « run » désigne une exécution unitaire de la lecture d'un chat ou d'une branche (auto-sync, vectorisation complète, relecture). Les fenêtres sont les groupes de messages soumis au modèle d'extraction.
- Les appels « payants » désignent les appels à un LLM ou à un fournisseur d'embeddings distant ; un modèle local a un coût de calcul et de latence, même sans facturation à l'usage.

## 1.7 Carte générale du dépôt

| Couche | Rôle | Exemples de modules |
|---|---|---|
| Entrée et cycle de vie | Enregistrement des hooks, ordre de démarrage, migration des réglages | `src/index.js`, `src/app/network-startup.js` |
| Mémoire événementielle | Extraction, stockage, recherche, injection | `src/features/eventbase/` |
| Ajouts VectTauri | Story State, Core Facts, inspecteur de récupération | `src/features/vecttauri/` |
| Recherche et stockage | Embeddings, backends, BM25, fusion, cache | `src/features/embedding/`, `src/features/vector-backend/`, `src/features/keyword-search/` |
| Modèles | Résolution des connexions, appels, JSON, files, délais, coûts | `src/features/llm-provider/` |
| Lore et narration | LoreBase, Entity-Lore, Living Lore, StoryArc, Reply Lore | `src/features/lorebase/`, `src/features/entity-lore/`, `src/features/living-lore/`, `src/features/eventbase/` |
| Évaluation et observabilité | Recall Lab, diagnostics, journaux, reçus mémoire | `src/features/recall-lab/`, `src/features/diagnostics/`, `src/features/recap/` |
| Interfaces | Réglages, pages, commandes, API publique, outils agent | `src/features/settings-panel/`, `src/features/slash-commands/`, `src/features/public-api/`, `src/features/agent-tools/` |
| Adaptateurs hôte | Événements, chats, lorebooks, secrets, profils | `src/sillytavern/` |
| Socle partagé | Budgets, nettoyage, formats, empreintes, verrous | `src/shared/` |

## 1.8 Repères de lecture pour la suite

Le rapport suit l'ordre suivant :

- **section 2** : les concepts d'IA, expliqués simplement puis rattachés au code ;
- **section 3** : l'architecture C4 et les diagrammes de séquence (le dossier `audit-ia/diagrams/` contient les sources) ;
- **section 4** : l'ordre d'exécution complet, du démarrage à l'après-réponse ;
- **sections 5 et 6** : les fonctionnalités EventBase, extraction puis récupération/injection ;
- **section 7** : embeddings, backend vectoriel et couche LLM ;
- **section 8** : lore, narration et évaluation associée ;
- **section 9** : exploitation, interfaces, sécurité, performances et tests ;
- **section 10** : le modèle de données Merise ;
- **section 11** : synthèse, limites, recommandations ;
- **section 12** : vérification contradictoire et matrice de preuves ;
- **section 13** : glossaire et index.

Les sections techniques détaillées produites par les agents sont conservées dans `audit-ia/sections/`. Le rapport principal les reprend, les hiérarchise et renvoie vers elles pour les fiches exhaustives. Les rapports de vérification complémentaires 12b, 12c et 12d y figurent également ; la section 12 en synthétise les conclusions.
