# Audit des concepts et fonctionnalités d'IA de VectTauri

**Mémoire longue, RAG, lore et évaluation : comprendre, vérifier et transmettre**

| | |
|---|---|
| **Projet audité** | VectTauri 2.0.0 — extension de mémoire pour TauriTavern / SillyTavern |
| **Commit de référence** | `301c129eba4b7ec2678a8035170ed4ab19150fa3` (1er janvier 2027) |
| **Date du rapport** | 2 janvier 2027 |
| **Périmètre** | 20 domaines fonctionnels, 449 fichiers JavaScript dans `src/` (dont 4 vendor), 107 279 lignes de source hors vendor |
| **Vérification** | Suite complète : 7 719 tests réussis, 6 ignorés, code de sortie 0 ; couverture : 90,13 % de lignes |
| **Nature** | Audit technique et pédagogique, revue contradictoire, sans modification du code applicatif |
| **Public** | Développeurs, mainteneurs, utilisateurs avancés et toute personne voulant comprendre l'IA réellement mise en œuvre |

> **Ce document n'est pas une documentation marketing.** Il décrit ce que le code fait, ce qu'il ne fait pas, ce qui est vérifié et ce qui reste incertain. Les affirmations structurantes sont rattachées à des fichiers et à des lignes du checkout audité. Les divergences avec le README sont signalées plutôt que lissées.
