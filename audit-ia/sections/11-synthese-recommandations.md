# 11. Synthèse, limites et recommandations

## 11.1 Bilan général

### 11.1.1 Ce que VectTauri est vraiment

VectTauri est une **couche d'orchestration de mémoire** pour TauriTavern / SillyTavern. Il ne fournit aucun modèle, ne modifie pas les poids d'un modèle et ne remplace pas le générateur de l'hôte. Il intervient à deux endroits :

- **en amont de la génération**, pour transformer la conversation en événements, enrichir le lorebook et entretenir une mémoire ;
- **au moment de la réponse**, pour retrouver, classer, budgéter et injecter les informations utiles.

Le travail d'IA se répartit ainsi :

| Famille | Ce que fait VectTauri | Nature |
|---|---|---|
| Extraction | Un LLM lit des fenêtres et produit des événements JSON | Génération structurée |
| Représentation | Un modèle d'embedding transforme textes et requêtes en vecteurs | Apprentissage représentationnel |
| Recherche | Similarité dense, BM25, fusion RRF, sparse vectors, filtres | Recherche d'information |
| Classement | Formule pondérée, diversité par type, déduplication, re-rank natif optionnel | Heuristiques + statistiques |
| Planification | Agent Mode écrit des requêtes complémentaires | LLM planificateur |
| Routage | StoryArc classe le message et oriente vers une lecture chronologique | LLM routeur |
| Lore | Jev note les entrées ; le modèle LoreBase choisit ou rédige ; Living Lore corrige | LLM de décision / génération |
| Synthèse | Story State écrit une note de situation | LLM de synthèse |
| Évaluation | Recall Lab mesure la récupération ; le banc LoreBase juge des scènes | Statistiques + LLM-as-a-judge |

Aucune de ces briques n'est nouvelle isolément. L'originalité de VectTauri est de les **assembler dans une chaîne cohérente**, avec des formats stables, des budgets, des reprises, des traces et une interface de contrôle.

### 11.1.2 Les idées fortes

1. **Mémoire atomique plutôt que résumé glissant.** L'événement structuré est une excellente unité : il préserve qui, quoi, où, quand, la cause et la conséquence, tout en restant assez petit pour être injecté. Il permet aussi de comparer les événements entre eux (supersession, état, présence).
2. **Deux signaux de recherche, pas un.** Le couple embedding + BM25 couvre le sens et l'exactitude lexicale. La fusion RRF puis le re-rank multi-critères constituent une réponse pragmatique aux limites d'une recherche purement vectorielle.
3. **La mémoire est un système, pas un appel.** Fenêtrage, reprise, empreintes, journal de lecture, auto-sync, idempotence, suppressions, imports : l'essentiel du code sert à rendre la mémoire **fiable dans le temps**, pas seulement à appeler un modèle.
4. **Séparer les rôles du lore.** Choisir (LoreBase), écrire (Entity-Lore), corriger (Living Lore), relier (StoryArc) et afficher (Reply Lore) sont des responsabilités distinctes. Cette séparation évite qu'un même appel LLM fasse tout et rend chaque étape testable.
5. **Sobriété par défaut.** Les fonctions les plus coûteuses ou les plus intrusives sont désactivées par défaut. L'utilisateur peut adopter la mémoire par étapes.
6. **Observabilité.** Last retrieval, « Where were we? », sources des souvenirs, reçu mémoire, diagnostic de contexte, compteurs d'appels et Recall Lab font partie du produit. C'est un différenciateur de confiance.

### 11.1.3 Niveau de maturité

Le socle est **mature sur le plan du génie logiciel** : tests nombreux, contrôles d'imports, découpage modulaire, gestion d'erreurs, versionnement des réglages, CI. Il est **moins mature sur le plan de la preuve de valeur** : l'effet réel sur la qualité des réponses RP n'est pas établi par une évaluation de bout en bout reproductible. C'est un décalage classique entre « le système fonctionne selon les spécifications » et « le système améliore ce que produit le modèle ».

## 11.2 Forces détaillées

| Force | Preuve / section | Portée |
|---|---|---|
| Chaîne de récupération sophistiquée | 6.1, 6.2, 7.3, 7.4 | Dense + BM25 + RRF + re-rank + filtres + diversité |
| Ingénierie de la fiabilité | 5.3, 6.3, 7.5 | Délais, files, reprises, disjoncteur, annulation, replis |
| Traçabilité | 6.16, 9.3 | Trace de récupération, sources, reçu, diagnostics |
| Outils d'évaluation | 9.2, 8.4.8 | Recall Lab, banc LoreBase, protocoles historiques |
| Séparation des rôles du lore | 8.1, 8.4 à 8.8 | Sélection, écriture, correction, liens |
| Attention à la sécurité des blocs | 2.12, 9.6 | Neutralisation des macros/balises, clés hors réglages |
| Couverture de tests | 1.2, 9.8 | 7 719 tests, 48 planchers, CI |
| Documentation de fond | README et `Doc/` | Très détaillée, avec réserves signalées en 11.4 |

## 11.3 Limites et risques

### 11.3.1 Limites de preuve

| Limite | Constat | Effet |
|---|---|---|
| Pas d'évaluation de bout en bout | Recall Lab mesure la récupération ; pas de mesure de la génération RP avec/sans mémoire, ni de l'extraction sur de vraies campagnes dans cet audit | Impossible d'affirmer que la mémoire améliore les réponses |
| Jeux étroits et historique | 14 rapports historiques, majoritairement sur une collection d'environ 89 événements ; baseline A instable ; pas de snapshot complet pour les anciens runs | Les scores ne sont pas comparables entre tous les runs |
| Harnais et rapports hors dépôt | Les 14 rapports historiques sont absents du dépôt et le harnais du protocole n'est pas versionné | Reproduction difficile |
| Juge LLM non indépendant | Banc LoreBase jugé par le modèle LoreBase ; labels subjectifs | Biais de confirmation possible |
| Tests simulés | Les tests valident des hôtes/backends simulés ; aucun LLM, Qdrant ou TauriTavern réel | La qualité réelle, la latence et les formats de fournisseurs restent à confirmer |
| Vérification hôte partielle | Contrôles d'imports d'hôte ignorés sans `ST_ROOT` ; e2e non exécuté | Compatibilité runtime non entièrement vérifiée |

### 11.3.2 Limites techniques et produit

| Limite | Détail | Où c'est traité |
|---|---|---|
| La qualité de l'extraction dépend fortement du modèle | Pas de schéma JSON imposé ; prompt et parseur tolérents ; événements perdus si sortie illisible ou fenêtre expirée | 5.7 |
| Le budget de contexte est une heuristique | 3 octets par token, minima protégés, priorités ; pas de validation sur TauriTavern réel | 6.19, 4.4 |
| Le re-rank n'est pas sémantique fin | C'est une formule ; il ne comprend pas la question comme un cross-encoder | 2.6, 6.6 |
| Qdrant requis pour l'essentiel des fonctions avancées | Agent Mode, StoryArc, LoreBase, Entity-Lore (par ricochet) et Living Lore ; Standard garde une recherche lexicale limitée | 7.3, 8 |
| Coût et latence croissent avec la mémoire | Auto-sync par tours de 2 messages, embeddings, liens, lore ; pas de benchmark de charge réel | 5.7, 7.6, 9.7 |
| Complexité de configuration | Beaucoup de réglages interdépendants ; les budgets de scène/profil actifs par défaut déclenchent un finalize perçu comme optionnel | 6.18, 6.19 |
| Dépendance à l'hôte et aux fournisseurs | Certains paramètres (`response_format`, reasoning, températures) varient ; comportements d'hôte non garantis | 7.5, 5.7 |
| Pas de graphe relationnel structuré | Les relations se lisent à partir des champs d'événements et d'index calculés | 5.5.4 |
| Ghosting risqué si la mémoire est pauvre | Retirer les messages lus peut appauvrir le contexte si l'extraction a manqué un détail | 6.12 |
| Injection de prompt | Les textes de chat et de lore sont des entrées non fiables ; la protection actuelle est de formatage, pas de sémantique | 2.12, 5.7, 9.6 |

### 11.3.3 Risques de sécurité et de confidentialité

- **Données envoyées aux fournisseurs.** Les fenêtres de chat, les requêtes d'embedding, les scènes et les entrées de lore peuvent quitter la machine. Le choix local (Ollama, vLLM, etc.) réduit ce risque, mais Qdrant distant, Jev et les fournisseurs cloud l'augmentent.
- **Contenu sensible dans les exports et journaux.** Les rapports Recall Lab, exports de collections et journaux de trace/raw LLM peuvent contenir du texte de RP ou des réglages complets. Le masquage des clés est correct ; la redaction du contenu ne l'est pas.
- **Clés API.** Le shim conserve une copie locale de certaines clés pour les appels WebView. C'est un choix nécessaire au fonctionnement, documenté, mais qui élargit la surface par rapport à un stockage exclusivement côté serveur.
- **Injection de prompt.** Les événements injectés sont nettoyés pour ne pas casser les balises ; les instructions contenues dans un chat, un lorebook importé ou une entrée vivante ne sont pas filtrées. Un modèle peut suivre une instruction malveillante. Les outils agent sont en lecture seule, ce qui limite les dégâts, mais ne les supprime pas.

## 11.4 Écarts et nuances documentaires à corriger

Le détail figure dans les sections 5.7.1, 6.18, 7.8, 8.12, 9.9, 7.2.1, 9.6.2, 9.6.3, 2.12 et dans la matrice de vérification. Les points les plus utiles à corriger en priorité sont :

| # | Documentation / interface | Réalité vérifiée | Effet |
|---|---|---|---|
| 1 | Query Tester : « Nothing is sent. » (Action, Diagnostics) | Envoie des requêtes d'embedding et, si activés, des appels Agent Mode/StoryArc ; ne rejoue pas profils, budget de scène ni finalize | Promesse de coût et de confidentialité trompeuse |
| 2 | Mémoire consciente : « aucun appel modèle en plus » | Option **Show stored events to the extractor** : aucun LLM d'extraction en plus, mais des embeddings de requête par fenêtre (jusqu'à 4, hors cache et texte vide) ; désactivée par défaut | Sous-estimation du coût |
| 3 | Qdrant : RRF « en un seul appel » | Le RRF est natif, mais une lecture dense parallèle est faite pour le cosinus ; le re-rank natif ajoute une recherche de seuil | Attente de latence et de coût |
| 4 | Hedge et file d'embeddings présentés largement | Limités aux insertions d'embeddings, pas aux requêtes ; vLLM/Custom sont tantôt « locaux », tantôt limités | Compréhension des performances |
| 5 | `eventBase.search()` présenté comme la recherche d'une réponse | Refusé hors Qdrant ; la doc développeur le précise, le README moins | Intégration d'extensions |
| 6 | Rapports Recall Lab cités | Les 14 rapports historiques sont absents du dépôt ; le harnais du protocole n'est pas versionné | Reproductibilité |
| 7 | Budgets « partagé » et « adaptatif » facultatifs | Le profil automatique et le budget de scène, actifs par défaut, déclenchent le finalize | Comportement par défaut mal compris |
| 8 | `state_basis` associé surtout à Character state hints | Demandé dès que `state_hints` **ou** `character_evolution` (actif par défaut) **ou** `sensory_memory` est actif | Attente sur le prompt |
| 9 | Testeur LoreBase « chaque réponse de la session » | Seuls les 20 derniers rapports de la session, tous chats confondus, sont conservés ; l'affichage filtre le chat courant | Observation |
| 10 | Living Lore : seuls les passages faux changent ; « retire les mises à jour » | Peut aussi ajouter un fait durable manquant ; les mises à jour retirées restent dans l'historique marquées | Compréhension de l'historique |
| 11 | « Query Tester » et `/vf-search` affichent « ce qu'EventBase injecterait » | L'aperçu n'applique ni profil mémoire, ni budget de scène, ni finalize, d'où un écart possible avec le bloc réellement injecté | Réglages |
| 12 | `Suppress all warnings` : « un rechargement les oublie » | La variable `public_api_write_questions_suppressed` est persistée dans les réglages | Attente de sécurité |
| 13 | `transformers` avec Qdrant | Échoue (501) ; fonctionne sur Standard | Installation |
| 14 | Fournisseurs d'embedding : liste README | Huit identifiants internes ; `llamacpp`, `koboldcpp`, `custom` passent par des profils ; `electronhub` est un héritage | Compréhension de la configurabilité |
| 15 | Exports et rapports | Contiennent du texte de RP / des réglages complets ; l'expurgation par clé ne les neutralise pas | Confidentialité |
| 16 | Prompt « aucun filtrage d'injection » | Aucun filtre sémantique ; seul le formatage des blocs mémoire est neutralisé | Sécurité |
| 17 | « Huit options » de continuité actives et « chaque ligne représente une paire » | Neuf interrupteurs sont actifs par défaut (`src/index.js:396-409`) et la migration de première mise à jour ne couvre que quatre paires (`src/index.js:843-846`), pas « Quote exact words » seule | Décompte et migration mal expliqués |

> **Recommandation transverse.** Ajouter des tests de vérité documentaire sur les promesses à fort impact (coût, réseau, portée des fonctions, limites de backend), pas seulement sur la présence de titres ou de constantes. Le contrat actuel `tests/docs-truth.test.js` est utile mais vérifie surtout que les phrases attendues existent.

## 11.5 Recommandations priorisées

| ID | Recommandation | Pourquoi | Effort | Priorité |
|---|---|---|---|---|
| **R1** | Construire et versionner une évaluation de bout en bout : labels d'extraction, questions de récupération, jugements de génération RP avec/sans mémoire ; exécuter sur une copie réelle de chat, avec TauriTavern/Qdrant et au moins deux fournisseurs | Sans cela, la valeur réelle et les régressions de qualité ne sont pas mesurables | L | **P0** |
| **R2** | Unifier le coût : compter embeddings, appels Agent Mode/StoryArc, liens et réessais ; exposer une estimation par tour et par session ; intégrer les embeddings au ledger de dépenses | Le coût actuel est partiel et le suivi s'arrête aux appels de génération | M | **P1** |
| **R3** | Renforcer l'extraction : schéma JSON optionnel/structuré, validation plus stricte, réessais ciblés, télémétrie des échecs et des fenêtres vides | La qualité de la mémoire dépend de l'extraction ; le format n'est aujourd'hui imposé que par le prompt | M | **P1** |
| **R4** | Rendre les diagnostics fidèles : soit faire rejouer par le Query Tester le profil, le budget de scène et le finalize, soit dire clairement qu'il ne montre que la pré-sélection et qu'il peut appeler le réseau | Évite les réglages fondés sur un aperçu différent du bloc réel | M | **P1** |
| **R5** | Sécurité et confidentialité : documenter les flux par fonctionnalité, expurger les exports/rapports/journaux de contenu, tester les injections de prompt simples, clarifier la conservation des clés WebView | Les données RP sont sensibles et les surfaces de sortie sont nombreuses | M | **P1** |
| **R6** | Mettre à jour la documentation et les libellés de l'interface sur les points du tableau 11.4 ; étendre les tests de vérité documentaire | La confiance dans un système complexe repose sur des promesses exactes | S | **P1** |
| **R7** | Rendre visible le budget par défaut : afficher que le profil automatique et le budget de scène imposent un plafond et un finalize, même quand les interrupteurs partagé/adaptatif sont off | Le comportement perçu comme « optionnel » ne l'est pas | S-M | **P2** |
| **R8** | Simplifier le parcours de configuration en étendant le Try-it preset existant en presets cohérents (minimal, recommandé, maximal), avec matrice des dépendances (Qdrant, modèle d'embedding, Jev) et diagnostic « pourquoi ce souvenir / pourquoi rien » | La richesse des réglages devient une barrière à l'adoption | M | **P2** |
| **R9** | Mesurer les performances et la charge : latence de retrieval, auto-sync, pics Agent Mode, coût mémoire, sur un vrai Qdrant et un vrai hôte | Aucune mesure de charge réelle n'existe dans cet audit | M | **P2** |
| **R10** | Rendre le banc LoreBase plus indépendant : juge différent du modèle évalué, échantillons plus larges, accord inter-juges, publication des scènes | Le juge actuel partage les biais du modèle évalué | S-M | **P2** |
| **R11** | Tester le chemin Standard en priorité si Qdrant reste optionnel ; documenter honnêtement la différence de rappel lexical | Une partie des utilisateurs restera sur Standard | M | **P2** |
| **R12** | Maintenir un journal d'audit par version majeure, avec les chiffres de tests et de coûts, à partir de cette matrice de preuves | Évite la dérive documentaire et facilite les comparaisons | S | **P2** |

## 11.6 Feuille de route proposée

**Court terme (2 à 4 semaines)**

- Versionner le harnais Recall Lab et les rapports historiques, ou indiquer clairement comment les régénérer.
- Corriger les libellés « Nothing is sent » et le comportement du Query Tester.
- Documenter le coût réel de la mémoire consciente et les exclusions de l'estimateur.
- Corriger les écarts de documentation à fort impact (tableau 11.4).
- Ajouter un test de non-régression sur le finalize par défaut.

**Moyen terme (1 à 3 mois)**

- Évaluation de bout en bout (R1), comptabilité complète des coûts (R2), extraction plus robuste (R3).
- Audit de sécurité ciblé sur l'injection de prompt et les exports.
- Mesures de latence et de charge (R9).

**Continu**

- Mettre à jour la matrice de preuves et les journaux à chaque version majeure.
- Rejouer les tests ciblés et la suite complète.
- Tenir la liste des écarts documentaires à jour ; ne pas laisser le README précéder le code.

## 11.7 Conclusion

VectTauri est un projet **techniquement sérieux et conceptuellement riche**. Il illustre bien ce que devient le RAG lorsqu'on le pousse au-delà d'un simple « cherche et colle » : une mémoire structurée, des signaux de recherche multiples, des budgets, de la traçabilité, des fonctions de lore et des outils de mesure. L'audit n'a pas trouvé de faiblesse architecturale majeure ; il a trouvé un déséquilibre entre **la maturité du code** et **la maturité de la preuve de valeur**, ainsi qu'une documentation qui survend parfois des comportements utiles mais plus limités qu'annoncé.

La priorité n'est donc pas d'ajouter une nouvelle technique d'IA. C'est de :

1. **mesurer** ce que la mémoire apporte réellement, sur de vraies parties et de vrais modèles ;
2. **rendre les coûts et les comportements par défaut lisibles** ;
3. **sécuriser et documenter** les flux de données et les limites ;
4. **consolider** ce qui existe déjà, dont la qualité d'ingénierie est l'un des principaux atouts.

Si ces quatre axes sont traités, VectTauri pourra passer du statut de **système impressionnant bien testé** à celui de **système dont on peut démontrer l'efficacité**, ce qui est le vrai critère pour une mémoire d'IA.
