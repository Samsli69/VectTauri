# VectTauri — Bibliographie annotée : mémoire longue, RAG et jeu de rôle

**Vérifié le 20 décembre 2026.** Chaque référence a été ouverte sur sa page primaire (arXiv, ACL Anthology, OpenAlex, IOS Press) pour vérifier titre, auteurs, année, venue et lien. `web_search` était indisponible (erreur d'authentification) ; la vérification s'est appuyée sur les API arXiv/OpenAlex et les pages ACL/IOS Press. Les résultats cités sont ceux des résumés vérifiés. **23 fiches : 19 évaluées par les pairs, 4 préprints ; 7 travaux 2025–2026.** La section 7 ajoute une veille de 10 travaux 2025–2026, majoritairement des prépublications, à lire avec prudence.

**Sélection.** *Self-RAG* (Asai et al., ICLR 2024) est écarté : ses jetons de réflexion supposent d'entraîner le modèle, peu transposable ici ; l'idée de retrieval adaptatif revient dans l'enquête Agentic RAG. *SCORE* (WWW 2026 Companion) est une piste voisine de SEEM, non retenue pour rester sous 24 fiches.

**Comment lire un article.** Cinq questions suffisent pour décider s'il aide VectTauri : (1) quelle tâche et quel jeu de données ? (2) quelle baseline ? (3) quelle métrique, et mesure-t-elle le rappel, la génération ou le coût ? (4) quelles limites les auteurs reconnaissent-ils ? (5) la tâche ressemble-t-elle à une campagne de jeu de rôle, ou à un questionnaire factuel ? Un article peut être excellent sans être transposable : la section 3 explique pourquoi.

Ce document accompagne le [parcours de formation](parcours-ia-llm.md) ; les deux sont référencés depuis l'[état des lieux](etat-des-lieux-2026-12-20.md).

---

## 1. Tableau récapitulatif

| Thème | Article | Année | Lien |
|---|---|---|---|
| Mémoire | Lewis et al., *RAG* | 2020 | [arXiv](https://arxiv.org/abs/2005.11401) |
| Mémoire | Liu et al., *Lost in the Middle* | 2024 | [DOI](https://doi.org/10.1162/tacl_a_00638) |
| Mémoire | Packer et al., *MemGPT* | 2023 | [arXiv](https://arxiv.org/abs/2310.08560) |
| Mémoire | Zhong et al., *MemoryBank* | 2024 | [DOI](https://doi.org/10.1609/aaai.v38i17.29946) |
| Mémoire | Park et al., *Generative Agents* | 2023 | [DOI](https://doi.org/10.1145/3586183.3606763) |
| Mémoire | Maharana et al., *LoCoMo* | 2024 | [DOI](https://doi.org/10.18653/v1/2024.acl-long.747) |
| Mémoire | Wu et al., *LongMemEval* | 2025 | [arXiv](https://arxiv.org/abs/2410.10813) |
| Mémoire | Xu et al., *A-MEM* | 2025 | [DOI](https://doi.org/10.52202/085713-0593) |
| Mémoire | Chhikara et al., *Mem0* | 2025 | [DOI](https://doi.org/10.3233/FAIA251160) |
| Mémoire | Gutiérrez et al., *HippoRAG* | 2024 | [DOI](https://doi.org/10.52202/079017-1902) |
| Mémoire | Edge et al., *GraphRAG* | 2024 | [arXiv](https://arxiv.org/abs/2404.16130) |
| Mémoire | Lu et al., *SEEM* | 2026 | [DOI](https://doi.org/10.18653/v1/2026.acl-long.277) |
| RP | Shao et al., *Character-LLM* | 2023 | [DOI](https://doi.org/10.18653/v1/2023.emnlp-main.814) |
| RP | Wang et al., *RoleLLM* | 2024 | [DOI](https://doi.org/10.18653/v1/2024.findings-acl.878) |
| RP | Wang et al., *InCharacter* | 2024 | [DOI](https://doi.org/10.18653/v1/2024.acl-long.102) |
| RP | Tu et al., *CharacterEval* | 2024 | [DOI](https://doi.org/10.18653/v1/2024.acl-long.638) |
| RP | Zhu et al., *CALYPSO* | 2023 | [DOI](https://doi.org/10.1609/aiide.v19i1.27534) |
| RP | Callison-Burch et al., *D&D as a Dialog Challenge* | 2022 | [DOI](https://doi.org/10.18653/v1/2022.emnlp-main.637) |
| RP | De Langis et al., *Mary, the Cheeseburger-Eating Vegetarian* | 2026 | [DOI](https://doi.org/10.18653/v1/2026.eacl-long.280) |
| RP | Berlaimont et al., *CriticaLLM* | 2026 | [arXiv](https://arxiv.org/abs/2610.21525) |
| Agents | Zhang et al., *Survey on Memory Mechanism of LLM-based Agents* | 2025 | [DOI](https://doi.org/10.1145/3748302) |
| Agents | Singh et al., *Agentic RAG: A Survey* | 2025 | [arXiv](https://arxiv.org/abs/2501.09136) |
| Agents | Es et al., *RAGAs* | 2024 | [DOI](https://doi.org/10.18653/v1/2024.eacl-demo.16) |

---

## 2. Fiches détaillées

### 2.1 RAG et mémoire longue

#### 1. Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks
**Lewis et al., 2020 — NeurIPS 2020.** [arXiv:2005.11401](https://arxiv.org/abs/2005.11401)

- **Résultats :** (1) mémoire paramétrique (seq2seq) + index dense de Wikipédia lu par un retriever ; (2) deux formulations, mêmes passages ou passages par jeton ; (3) état de l'art sur trois QA ouvertes, textes plus spécifiques, divers et factuels.
- **VectTauri :** EventBase est la mémoire non paramétrique, le chat la mémoire paramétrique ; séparer erreur de récupération et de génération. Les `event_id` et la provenance sont un atout.
- **Pédagogie :** RAG est un pipeline retrieval → génération, pas « le modèle se souvient ».
- **Preuve :** NeurIPS 2020, pairs. Limites : QA Wikipédia, générateur fine-tuné, pas de dialogue long ni de JDR.

#### 2. Lost in the Middle: How Language Models Use Long Contexts
**Liu et al., 2024 — TACL 2024 (arXiv 2023).** [DOI:10.1162/tacl_a_00638](https://doi.org/10.1162/tacl_a_00638)

- **Résultats :** (1) QA multi-documents et récupération clé-valeur ; (2) performance maximale quand l'information pertinente est au début ou à la fin, chute au milieu ; (3) même pour les modèles « long contexte ».
- **VectTauri :** argument pour l'ordre d'injection : Core Facts et Story State aux extrémités, éviter qu'un souvenir décisif soit enterré au milieu d'EventBase ; tester la position dans Recall Lab.
- **Pédagogie :** une fenêtre large n'est pas une garantie d'attention ; la position change l'usage.
- **Preuve :** TACL 2024, pairs. Limites : tâches synthétiques anglaises, pas de RP.

#### 3. MemGPT: Towards LLMs as Operating Systems
**Packer et al., 2023 — préprint arXiv (v2, février 2024).** [arXiv:2310.08560](https://arxiv.org/abs/2310.08560)

- **Résultats :** (1) gestion de contexte virtuel, niveaux de mémoire façon système d'exploitation ; (2) interruptions pour le contrôle ; (3) analyse de documents longs et chat multi-sessions (se souvenir, réfléchir, évoluer).
- **VectTauri :** Story State/Core Facts = contexte de travail, EventBase = archive ; `updates` = auto-édition limitée. Risque : réécriture non bornée ; prévoir audit et arbitrage des conflits.
- **Pédagogie :** hiérarchie de mémoire et pagination ; « stocker » ≠ « choisir quoi mettre dans le contexte ».
- **Preuve :** préprint, aucune venue peer-reviewed identifiée (OpenAlex, déc. 2026). Limites : travail système, pas de JDR.

#### 4. MemoryBank: Enhancing Large Language Models with Long-Term Memory
**Zhong et al., 2024 — AAAI 2024 (arXiv 2023).** [DOI:10.1609/aaai.v38i17.29946](https://doi.org/10.1609/aaai.v38i17.29946)

- **Résultats :** (1) oubli inspiré de la courbe d'Ebbinghaus ; (2) renforcement selon le temps écoulé et l'importance ; (3) SiliconFriend évalué sur dialogues réels et simulés.
- **VectTauri :** ancêtre du re-rank (fraîcheur + importance) et des paliers 12/120 messages ; la protection des fils et des épingles est une politique d'oubli, à rendre explicite et testable.
- **Pédagogie :** oublier est une fonctionnalité ; attention au caractère circulaire des utilisateurs simulés.
- **Preuve :** AAAI 2024, pairs. Limites : chatbot compagnon, évaluations qualitatives/simulées, pas de JDR.

#### 5. Generative Agents: Interactive Simulacra of Human Behavior
**Park et al., 2023 — UIST 2023.** [DOI:10.1145/3586183.3606763](https://doi.org/10.1145/3586183.3606763)

- **Résultats :** (1) flux de mémoire + récupération dynamique ; (2) réflexions de plus haut niveau pour planifier ; (3) 25 agents ; l'ablation montre que observation, planification et réflexion comptent (fête de la Saint-Valentin).
- **VectTauri :** proche du re-rank et du Summarizer/Story State ; risque de dérive des résumés ; vérifier la fidélité, pas seulement la plausibilité.
- **Pédagogie :** mémoire = flux + récupération + réflexion ; crédibilité ≠ exactitude.
- **Preuve :** UIST 2023, pairs. Limites : petit bac à sable, jugement humain, pas de QA long terme.

#### 6. Evaluating Very Long-Term Conversational Memory of LLM Agents (LoCoMo)
**Maharana et al., 2024 — ACL 2024.** [DOI:10.18653/v1/2024.acl-long.747](https://doi.org/10.18653/v1/2024.acl-long.747)

- **Résultats :** (1) 300 tours, 9 000 jetons en moyenne, jusqu'à 35 sessions ; (2) QA, résumé d'événements, dialogue multimodal ; (3) long contexte et RAG aident mais restent loin des humains ; temporalité et causalité difficiles.
- **VectTauri :** benchmark à imiter, pas suffisant : 35 sessions face à des milliers de messages ; construire des questions RP et tester causalité/temporalité.
- **Pédagogie :** la mémoire est plusieurs tâches ; un score unique masque les faiblesses.
- **Preuve :** ACL 2024, pairs. Limites : synthétique, anglais, utilisateur-assistant, QA.

#### 7. LongMemEval: Benchmarking Chat Assistants on Long-Term Interactive Memory
**Wu et al., 2025 — ICLR 2025.** [arXiv:2410.10813](https://arxiv.org/abs/2410.10813)

- **Résultats :** (1) 500 questions, cinq capacités : extraction, multi-sessions, temporel, mises à jour de connaissance, abstention ; (2) chute d'environ 30 % sur la mémorisation ; (3) indexation/récupération/lecture ; optimisations : décomposition par session, clés enrichies par les faits, requête sensible au temps.
- **VectTauri :** ajouter à Recall Lab abstention, mises à jour (`updates`, fausse supersession), temporalité ; piste : expansion de requête temporelle.
- **Pédagogie :** indexer, récupérer, lire sont trois étapes ; l'abstention est une compétence.
- **Preuve :** ICLR 2025, pairs. Limites : chat, faits utilisateur, pas de fiction multi-personnages.

#### 8. A-MEM: Agentic Memory for LLM Agents
**Xu et al., 2025 — NeurIPS 2025 (arXiv février 2025).** [DOI:10.52202/085713-0593](https://doi.org/10.52202/085713-0593)

- **Résultats :** (1) notes Zettelkasten (description contextuelle, mots-clés, tags) ; (2) liens automatiques entre souvenirs ; (3) évolution des souvenirs existants ; dépasse les baselines sur six modèles de base.
- **VectTauri :** `updates` est une version artisanale de l'évolution ; piste : typer les liens (causal, temporel, supersession, contradiction) et garder les versions. Risque : réécrire l'histoire sans provenance.
- **Pédagogie :** mémoire en réseau, mais évoluer = perdre l'état antérieur ; la traçabilité est le prix.
- **Preuve :** NeurIPS 2025, pairs. Limites : benchmarks, appels LLM en plus, pas de JDR.

#### 9. Mem0: Building Production-Ready AI Agents with Scalable Long-Term Memory
**Chhikara et al., 2025 — ECAI 2025 (IOS Press, FAIA 413, p. 2993–3000 ; arXiv avril 2025).** [DOI:10.3233/FAIA251160](https://doi.org/10.3233/FAIA251160)

- **Résultats :** (1) extraction, consolidation, récupération ; (2) 26 % d'amélioration relative LLM-as-a-Judge vs baseline OpenAI, +2 % avec mémoire graphe ; (3) 91 % de latence p95 en moins, plus de 90 % de jetons économisés vs contexte complet.
- **VectTauri :** consolidation/dédoublonnage et coût/latence ; reproduire l'A/B chez soi, les auteurs sont ceux de Mem0.
- **Pédagogie :** mémoire de production = compromis exactitude/latence/jetons ; juge LLM utile mais biaisé.
- **Preuve :** ECAI 2025, pairs. Limites : LOCOMO, juge LLM, auteurs intéressés, pas de JDR.

#### 10. HippoRAG: Neurobiologically Inspired Long-Term Memory for Large Language Models
**Gutiérrez et al., 2024 — NeurIPS 2024.** [DOI:10.52202/079017-1902](https://doi.org/10.52202/079017-1902)

- **Résultats :** (1) graphe de connaissances + Personalized PageRank ; (2) jusqu'à 20 % de gain en QA multi-sauts ; (3) une étape égale ou dépasse IRCoT, 10–30× moins cher, 6–13× plus rapide.
- **VectTauri :** proche de StoryArc ; piste : score de type PageRank sur le graphe d'événements ; risque : coût et erreurs d'arêtes.
- **Pédagogie :** mémoire associative vs similarité ; le graphe apporte le multi-saut.
- **Preuve :** NeurIPS 2024, pairs. Limites : QA multi-sauts, coût du graphe, pas de JDR.

#### 11. From Local to Global: A Graph RAG Approach to Query-Focused Summarization
**Edge et al., 2024 — préprint arXiv.** [arXiv:2404.16130](https://arxiv.org/abs/2404.16130)

- **Résultats :** (1) graphe d'entités construit par un LLM ; (2) résumés de communautés pré-générés ; (3) réponses partielles combinées ; sur ~1 M de jetons, meilleure compréhension globale et diversité que le RAG classique.
- **VectTauri :** questions « résume toute l'histoire » ; piste : résumés de communautés StoryArc hors ligne ; risque : coût, dérive, préprint.
- **Pédagogie :** questions locales vs globales ; le RAG classique est local.
- **Preuve :** préprint 2024, pas de venue peer-reviewed identifiée. Limites : coût, résumé de corpus, pas de JDR.

#### 12. Structured Episodic Event Memory (SEEM)
**Lu et al., 2026 — ACL 2026 (long, p. 6125–6141 ; arXiv janvier 2026).** [DOI:10.18653/v1/2026.acl-long.277](https://doi.org/10.18653/v1/2026.acl-long.277)

- **Résultats :** (1) graphe de faits + mémoire épisodique dynamique ; (2) cadres d'événements épisodiques avec provenance ; (3) fusion associative et expansion de provenance inversée ; sur LoCoMo/LongMemEval, meilleure cohérence narrative et consistance logique.
- **VectTauri :** EventBase (cause, résultat, personnages, lieux) = cadres d'événements ; piste : provenance vers les messages et expansion inverse ; risque : complexité, benchmarks seulement.
- **Pédagogie :** épisodique vs sémantique ; la provenance permet de remonter du résumé à la scène.
- **Preuve :** ACL 2026, pairs. Limites : benchmarks, pas de JDR, à répliquer.

### 2.2 Jeu de rôle, personnages et narration

#### 13. Character-LLM: A Trainable Agent for Role-Playing
**Shao et al., 2023 — EMNLP 2023.** [DOI:10.18653/v1/2023.emnlp-main.814](https://doi.org/10.18653/v1/2023.emnlp-main.814)

- **Résultats :** (1) entraîne des agents à incarner Beethoven, Cléopâtre, César ; (2) profils édités en expériences ; (3) entretiens pour vérifier la mémorisation du personnage et des expériences.
- **VectTauri :** la cohérence vient d'expériences vécues, pas seulement d'une fiche ; Entity-Lore pourrait inclure des expériences ; VectTauri ne fine-tune pas.
- **Pédagogie :** role-play = modélisation d'expériences ; entraînement ≠ prompting.
- **Preuve :** EMNLP 2023, pairs. Limites : personnages historiques, entraînement, pas de mémoire longue.

#### 14. RoleLLM: Benchmarking, Eliciting, and Enhancing Role-Playing Abilities of Large Language Models
**Wang et al. (Zekun Moore Wang et al.), 2024 — Findings of ACL 2024 (arXiv 2023).** [DOI:10.18653/v1/2024.findings-acl.878](https://doi.org/10.18653/v1/2024.findings-acl.878)

- **Résultats :** (1) quatre étapes : profils de 100 rôles, instructions, prompting, fine-tuning ; (2) RoleBench, 168 093 échantillons ; (3) RoleLLaMA/RoleGLM approchent RoleGPT (GPT-4).
- **VectTauri :** taxonomie de profils (identité, intérêts, points de vue, expériences, relations, style) pour Entity-Lore ; fine-tuning indisponible.
- **Pédagogie :** role-play = connaissance + style ; le fine-tuning explique une partie des gains.
- **Preuve :** Findings ACL 2024, pairs. Limites : entraînement, benchmark statique, pas de mémoire.

#### 15. InCharacter: Evaluating Personality Fidelity in Role-Playing Agents through Psychological Interviews
**Wang et al. (Xintao Wang et al.), 2024 — ACL 2024 (arXiv 2023).** [DOI:10.18653/v1/2024.acl-long.102](https://doi.org/10.18653/v1/2024.acl-long.102)

- **Résultats :** (1) entretiens psychologiques au lieu d'auto-évaluation ; (2) 32 personnages, 14 échelles ; (3) jusqu'à 80,7 % d'alignement avec la perception humaine.
- **VectTauri :** méthode pour tester Entity-Lore par questions ciblées ; risque : personnalité statique, pas la dérive après 500 messages.
- **Pédagogie :** mesurer un personnage = problème de validité psychologique ; l'entretien reste un proxy.
- **Preuve :** ACL 2024, pairs. Limites : statique, pas de mémoire, pas de JDR.

#### 16. CharacterEval: A Chinese Benchmark for Role-Playing Conversational Agent Evaluation
**Tu et al., 2024 — ACL 2024.** [DOI:10.18653/v1/2024.acl-long.638](https://doi.org/10.18653/v1/2024.acl-long.638)

- **Résultats :** (1) 1 785 dialogues, 23 020 exemples, 77 personnages ; (2) 13 métriques, 4 dimensions ; (3) les LLM chinois surpassent GPT-4 en RP chinois.
- **VectTauri :** grille de métriques (connaissance, personnalité, style) pour Entity-Lore/Story State ; risque : chinois, statique.
- **Pédagogie :** plusieurs dimensions ; un score unique masque la cause.
- **Preuve :** ACL 2024, pairs. Limites : chinois, statique, pas de mémoire.

#### 17. CALYPSO: LLMs as Dungeon Masters' Assistants
**Zhu et al., 2023 — AIIDE 2023.** [DOI:10.1609/aiide.v19i1.27534](https://doi.org/10.1609/aiide.v19i1.27534)

- **Résultats :** (1) évaluation formative avec des maîtres de jeu (MJ) ; (2) interfaces LLM qui distillent le contexte et aident à brainstormer ; (3) texte haute fidélité présentable et idées basse fidélité, agence créative préservée.
- **VectTauri :** posture d'assistant de mémoire pour le MJ/le joueur, pas de MJ autonome ; proposer des souvenirs comme matière première. Risque : étude qualitative, pas de mémoire longue.
- **Pédagogie :** l'évaluation formative précède la sommative ; la valeur d'un outil créatif se mesure à ce qu'il laisse faire.
- **Preuve :** AIIDE 2023, pairs. Limites : qualitatif, assistant, pas de mémoire longue.

#### 18. Dungeons and Dragons as a Dialog Challenge for Artificial Intelligence
**Callison-Burch et al., 2022 — EMNLP 2022.** [DOI:10.18653/v1/2022.emnlp-main.637](https://doi.org/10.18653/v1/2022.emnlp-main.637)

- **Résultats :** (1) près de 900 parties, 7 000 joueurs, 800 000 tours, 500 000 lancers, 58 M de mots ; (2) LM en personnage ou MJ, en ou hors personnage ; (3) évaluation humaine de plausibilité et automatique de l'état ; le suivi de l'état est examiné.
- **VectTauri :** JDR = dialogue + état ; `state_basis`, Story State, cause/résultat capturent cet état ; évaluer la cohérence d'état séparément.
- **Pédagogie :** prédire l'état du monde, pas seulement une réplique plausible ; annotations partielles = limites.
- **Preuve :** EMNLP 2022, pairs. Limites : données de parties réelles, annotations partielles, pas de mémoire longue.

#### 19. Mary, the Cheeseburger-Eating Vegetarian: Do LLMs Recognize Incoherence in Narratives?
**De Langis et al., 2026 — EACL 2026 (long, p. 5958–5970 ; arXiv décembre 2025).** [DOI:10.18653/v1/2026.eacl-long.280](https://doi.org/10.18653/v1/2026.eacl-long.280)

- **Résultats :** (1) les représentations internes identifient les événements incohérents ; (2) la séparation disparaît à la fin du récit et faiblit pour les différences subtiles ; (3) la note globale échoue, même avec du raisonnement ; les violations de cadre sont plus détectées que les violations de trait (Mary végétarienne).
- **VectTauri :** ne pas faire confiance à un juge LLM pour la cohérence des personnages/Story State ; tester des traits précis et garder une revue humaine.
- **Pédagogie :** ce que le modèle représente ≠ ce qu'il dit ; le raisonnement ne corrige pas tout.
- **Preuve :** EACL 2026, pairs. Limites : récits appariés anglais, pas de JDR.

#### 20. CriticaLLM: Using LLMs as Autonomous Game Master for Tabletop Role-Playing Games
**Berlaimont et al., 2026 — préprint arXiv (octobre 2026).** [arXiv:2610.21525](https://arxiv.org/abs/2610.21525)

- **Résultats :** (1) MJ entièrement automatisé (histoire, exploration, combat) ; (2) évaluation avec de vrais joueurs de JDR ; (3) diversité des intrigues et antagonistes sur quatre LLM.
- **VectTauri :** signal pour les fonctions MJ/narration ; l'évaluation par joueurs réels est la bonne direction. Risque : préprint, petit échantillon, pas de mémoire longue.
- **Pédagogie :** un MJ autonome est une boucle de jeu, pas un générateur de texte.
- **Preuve :** préprint arXiv 2026, non évalué par les pairs. Limites : petit échantillon, pas de campagne.

### 2.3 Agents, évaluation et synthèses

#### 21. A Survey on the Memory Mechanism of Large Language Model-based Agents
**Zhang et al., 2025 — ACM TOIS 43(6), p. 1–47 (arXiv 2024).** [DOI:10.1145/3748302](https://doi.org/10.1145/3748302)

- **Résultats :** (1) quoi/pourquoi de la mémoire ; (2) conception et évaluation du module ; (3) applications, limites, directions futures.
- **VectTauri :** carte pour situer EventBase, Story State, Core Facts, StoryArc ; à lire comme un index, pas comme une preuve.
- **Pédagogie :** quoi stocker, comment organiser, comment évaluer = squelette d'un design document.
- **Preuve :** ACM TOIS 2025, pairs. Limites : enquête, pas d'expérience.

#### 22. Agentic Retrieval-Augmented Generation: A Survey on Agentic RAG
**Singh et al., 2025 — préprint arXiv (v4, 2026).** [arXiv:2501.09136](https://arxiv.org/abs/2501.09136)

- **Résultats :** (1) agents intégrés au pipeline RAG ; (2) taxonomie : cardinalité, structure de contrôle, autonomie, représentation des connaissances ; (3) défis : évaluation, coordination, mémoire, efficacité, gouvernance.
- **VectTauri :** Agent Mode et StoryArc sont des formes d'Agentic RAG ; la taxonomie aide à choisir planification/réflexion/outils. Risque : préprint, pas d'expérience.
- **Pédagogie :** passer de « une requête, un top-K » à planifier → chercher → lire → décider ; chaque boucle coûte.
- **Preuve :** préprint 2025 (v4 2026), non évalué par les pairs. Limites : enquête, hors JDR.

#### 23. RAGAs: Automated Evaluation of Retrieval Augmented Generation
**Es et al., 2024 — EACL 2024 System Demonstrations, p. 150–158 (arXiv 2023).** [DOI:10.18653/v1/2024.eacl-demo.16](https://doi.org/10.18653/v1/2024.eacl-demo.16)

- **Résultats :** (1) évaluation sans référence ; (2) pertinence des passages, fidélité de l'exploitation, qualité de la génération ; (3) cycles d'évaluation plus rapides.
- **VectTauri :** Recall Lab couvre la récupération, pas la fidélité de la réponse ; piste : mesurer si la réponse s'appuie sur les événements injectés. Risque : juge LLM, pas de JDR.
- **Pédagogie :** séparer retrieval et génération ; sans référence = rapide mais dépendant d'un juge.
- **Preuve :** EACL 2024 (démonstration), pairs. Limites : juge LLM, pas de vérité terrain, pas de RP.

---

## 3. Limites de la transposition : pourquoi les benchmarks QA ne suffisent pas pour le RP long-cours

**1. La cible diffère.** LoCoMo et LongMemEval demandent de retrouver un fait et de répondre correctement. Un JDR long-cours demande cohérence narrative, voix de personnage, tension dramatique, agence du joueur, et parfois réécriture (retcon). Un rappel exact peut nuire : spoiler, répétition, sur-explication d'un secret.

**2. La vérité est plurielle.** En QA, une réponse est annotée correcte. En RP, plusieurs suites sont acceptables, et la « bonne » mémoire dépend de ce que le joueur veut raconter. Les benchmarks ne mesurent pas l'utilité d'un souvenir dans une scène, seulement sa présence dans le top-K.

**3. Les données ne ressemblent pas.** LoCoMo et LongMemEval sont majoritairement des dialogues anglais utilisateur-assistant, avec des faits personnels. Le RP est multijoueur, multilingue, avec entités fictives, croyances erronées, narrateurs non fiables et secrets. VectTauri distingue `observed`, `belief` et `report` (`state_basis`), distinction absente des benchmarks : c'est une force à évaluer.

**4. Les métriques de récupération ne mesurent pas la scène.** Recall@K, MRR et nDCG disent si un événement étiqueté est retrouvé, pas si son injection améliore la réponse. Recall Lab est un bon diagnostic de récupération, à compléter par des mesures de génération et des jugements de joueurs. Les juges LLM ont leurs angles morts : Mary (EACL 2026) montre qu'ils échouent à signaler les violations de traits de personnage.

**5. Les gains récents ne sont pas transférés.** A-MEM, Mem0 et SEEM sont évalués sur des benchmarks de mémoire conversationnelle. Rien ne garantit que leurs gains tiennent sur des campagnes de milliers de messages, avec plusieurs personnages, un lorebook et des secrets. Leurs coûts (appels LLM de liaison, graphe) ne sont pas évalués dans le contexte de VectTauri. Les études RP (CALYPSO, D&D, CriticaLLM) sont formatives ou petites ; aucune ne teste une mémoire longue de type EventBase sur une campagne complète.

---

## 4. Cinq lectures prioritaires

1. **Lewis et al. (2020), RAG** — la base : mémoire paramétrique vs non paramétrique, retrieval et génération comme deux problèmes distincts.
2. **Liu et al. (2024), Lost in the Middle** — l'argument le plus actionnable : l'ordre et la position des souvenirs comptent autant que leur présence.
3. **Park et al. (2023), Generative Agents** — la référence pour la récupération par fraîcheur/importance/pertinence et la réflexion ; ancêtre du re-rank et du Summarizer.
4. **Xu et al. (2025), A-MEM** — la mémoire comme réseau de notes liées, avec évolution ; le cadre le plus proche de `updates` et des liens StoryArc.
5. **Wu et al. (2025), LongMemEval** — la meilleure feuille de route pour évaluer la mémoire : mises à jour, abstention, temporalité, multi-sessions.

**En complément RP :** CALYPSO (2023) pour la posture d'assistant du MJ, InCharacter (2024) pour l'évaluation des personnages. **À lire avec prudence :** Mary (2026), pour ne pas faire confiance à un juge LLM sur la cohérence.

---

## 5. Ce que la littérature ne prouve pas pour le RP

- **Les poids de re-rank de VectTauri** (0,55/0,20/0,15/0,10) ne sont pas validés pour le RP. Ils s'inspirent de Generative Agents et MemoryBank, mais aucune étude ne montre que ce vecteur est optimal sur des campagnes longues.
- **Aucune preuve que StoryArc (graphe de liens) bat la recherche hybride simple en RP.** HippoRAG, GraphRAG et SEEM mesurent du QA multi-sauts ou de la cohérence sur benchmarks ; l'expérience de jeu n'est pas mesurée.
- **Aucune preuve que LoreBase (sélection LLM d'entrées) bat les déclencheurs par mots-clés en RP.** CALYPSO est qualitatif ; CharacterEval et InCharacter évaluent des personnages statiques, pas la sélection de lore en contexte.
- **Aucune preuve que l'extraction consciente (`updates`) réduit les contradictions en RP long.** LongMemEval teste la mise à jour de faits utilisateur ; A-MEM l'évolution de notes ; ni l'un ni l'autre ne teste croyances de personnages, secrets ou retcons.
- **Aucune preuve qu'il faut « plus de mémoire ».** Lost in the Middle suggère que le milieu d'un long contexte est mal exploité ; l'effet d'un budget plus grand sur l'immersion, la voix et la tension n'est pas mesuré. Plus de souvenirs peut produire plus de spoilers et de répétitions.
- **Aucun benchmark public de cohérence de campagne JDR, de mémoire multi-personnages ou de RP en français.** Les métriques disponibles viennent du QA ou de la psychologie.
- **Aucune donnée sur la vie privée, le consentement, la suppression et l'isolation de branches.** Ce sont des exigences produit, pas des résultats de recherche.
- **Aucune preuve que les juges LLM (RAGAS, LLM-as-a-Judge) sont fiables pour la voix et la cohérence.** Mary (2026) montre des angles morts précis sur les traits de personnage.

---

## 6. Trois pistes pour VectTauri

1. **Étendre Recall Lab** avec les catégories de LongMemEval (mise à jour, abstention, temporalité, multi-session) et des catégories RP (croyance vs fait, trait de personnage, secret, retcon, cohérence d'objet/lieu). L'outil existe ; il manque les questions et les labels.
2. **Mesurer la génération, pas seulement la récupération.** Ajouter des indicateurs de fidélité aux événements injectés (inspirés de RAGAS) et une évaluation humaine courte sur cohérence, voix et agence pour tout changement de modèle ou de poids.
3. **Tester les hypothèses de graphe et de liens** (StoryArc, `updates`, provenance, expansion inverse) par A/B sur des campagnes réelles, en mesurant coût, latence et qualité narrative. A-MEM, HippoRAG et SEEM sont des hypothèses prometteuses, pas des preuves transposées.

---

## 7. Veille 2026 — prépublications directement liées au RP et à la mémoire

Ces travaux ne sont pas (ou pas encore) évalués par les pairs au 20 décembre 2026, sauf mention contraire. Ils servent à orienter des hypothèses, pas à justifier un choix par un chiffre. Les liens et les résultats cités viennent des pages arXiv vérifiées le 20/12/2026.

### 7.1 StoryBench — évaluer la mémoire dans une fiction interactive
**Wan & Ma, 2025 — prépublication.** [arXiv:2506.13356](https://arxiv.org/abs/2506.13356)

- **Résultat :** benchmark de mémoire longue fondé sur des jeux de fiction interactive à embranchements, avec deux régimes : retour immédiat ou obligation de remonter et corriger un choix antérieur.
- **Pour VectTauri :** c'est le benchmark le plus proche d'une campagne à branches ; il donne des idées de questions pour Recall Lab (conséquences d'un choix, retour arrière, dépendances entre scènes) sans être un benchmark RP multi-personnages.

### 7.2 ReverieMem — mémoire bornée par la perspective du personnage
**Tang et al., 2026 — prépublication.** [arXiv:2606.25632](https://arxiv.org/abs/2606.25632)

- **Résultat :** architecture à trois couches (souvenirs épisodiques à la première personne, faits sémantiques étiquetés par visibilité, schémas de personnalité) ; sur KBF-QA (4 386 questions, 8 romans), +34,6 points de fidélité aux frontières de connaissance par rapport à la meilleure référence.
- **Pour VectTauri :** soutient directement un mode « lentille de personnage » qui filtre les souvenirs privés selon `informed_characters` ; c'est une piste pour le « qui sait quoi », à mesurer avant de promettre le secret.

### 7.3 MemRole — de la mémoire à la décision du personnage
**Li et al., 2026 — prépublication.** [arXiv:2611.01778](https://arxiv.org/abs/2611.01778)

- **Résultat :** schéma de raisonnement en trois temps (comprendre le contexte, activer les souvenirs, planifier la réponse) et entraînement par auto-distillation ; +15,2 points sur le role-play ancré dans la mémoire par rapport au modèle de base.
- **Pour VectTauri :** la mémoire ne sert pas seulement à retrouver un fait, mais à décider quoi faire ; cela suggère un bloc « ce que le personnage a vécu / ce que cela change pour lui » plutôt qu'une simple liste d'événements. L'entraînement n'est pas transposable ici, l'idée de schéma l'est.

### 7.4 NarraWorld — mémoire structurée de monde, de croyances et de branches
**Tian et al., 2026 — prépublication.** [arXiv:2609.32401](https://arxiv.org/abs/2609.32401)

- **Résultat :** graphe partagé ancré dans les preuves, décliné en quatre vues (faits du monde, croyances par personnage, développements ouverts, branches hypothétiques) ; agrégation hiérarchique scène → intrigue → récit et reconstruction planifiée sous budget de jetons.
- **Pour VectTauri :** la meilleure description de ce que pourraient devenir StoryArc, Story State et les fils ouverts sans remplacer les événements ; la séparation « faits / croyances / développements ouverts / branches » est directement réutilisable.

### 7.5 PHASE-Tree — évolution de l'état des personnages
**Tang et al., 2026 — prépublication.** [arXiv:2608.06975](https://arxiv.org/abs/2608.06975)

- **Résultat :** arbre d'état de personnage à plusieurs échelles (identité immuable, persona, session, moment), avec mises à jour locales ; sur LongEvoRoleBench, la variante textuelle arrive première sur 11 des 12 cellules face aux variantes internes.
- **Pour VectTauri :** donne un modèle pour `evolution` et Entity-Lore : distinguer l'identité stable, la persona qui évolue et l'état de scène. VectTauri ne doit pas devenir un tracker, mais peut structurer ses fiches ainsi.

### 7.6 CertMem — répondre « je ne sais pas » quand les sources se contredisent
**Huang et al., 2026 — prépublication.** [arXiv:2612.24625](https://arxiv.org/abs/2612.24625)

- **Résultat :** mémoire qui ordonne partiellement les versions d'un fait et ne renvoie une valeur que si elle tient dans toutes les réparations préférées ; sinon, elle répond que la réponse n'est pas déterminée et pourquoi. Réduit fortement les réponses fausses dans les conflits, suppressions et preuves partiellement ordonnées.
- **Pour VectTauri :** cadre direct pour la supersession et les conflits : mieux vaut « plusieurs versions existent, voici lesquelles » qu'un fait périmé présenté avec assurance. Complète `updates`, `state_basis` et les étiquettes de version.

### 7.7 MGTM — localité temporelle et coût d'écriture
**Sun et al., 2026 — prépublication.** [arXiv:2612.14626](https://arxiv.org/abs/2612.14626)

- **Résultat :** mémoire à deux niveaux : unités d'écriture disjointes, chacune produisant un résumé parent et des faits enfants ; un hit sur le résumé ramène tous ses enfants, et la recherche dense + BM25 complète les autres unités. Jusqu'à 22,3 % des jetons d'écriture de plusieurs baselines pour des scores comparables.
- **Pour VectTauri :** proche du couple fenêtre EventBase / événements enfants ; piste pour réduire le coût d'extraction et préserver la localité d'une scène. À tester contre la perte de détail.

### 7.8 ConStory-Bench — taxonomie des incohérences narratives
**Li et al., 2026 — prépublication.** [arXiv:2603.05890](https://arxiv.org/abs/2603.05890)

- **Résultat :** 2 000 prompts, 5 catégories d'erreurs et 19 sous-types ; les erreurs factuelles et temporelles dominent, apparaissent plutôt au milieu des récits et dans les segments à forte entropie ; un vérificateur automatique est proposé avec preuves textuelles.
- **Pour VectTauri :** fournit une grille pour un futur « contrôle de continuité » et pour des questions Recall Lab de type « fait / temporalité / objet / lieu ». Rappelle qu'un juge global de cohérence est insuffisant.

### 7.9 Sécurité de la mémoire (complément)
Deux travaux récents utiles pour le volet sécurité : l'enquête de **Lin et al., 2026**, *A Survey on Long-Term Memory Security in LLM Agents* ([arXiv:2604.16548](https://arxiv.org/abs/2604.16548)), dont la version arXiv est présentée par les auteurs comme une version étendue d'un article EMNLP 2026, et qui organise attaques et défenses sur le cycle de vie de la mémoire (écriture, stockage, récupération, exécution, partage, oubli), et **Sui et al., 2026**, *One Bad Apple Spoils the Bunch* ([arXiv:2612.13381](https://arxiv.org/abs/2612.13381)), qui traite la réparation d'une mémoire empoisonnée. Pour VectTauri : les collections partagées et les imports sont des entrées de confiance à documenter ; la provenance et la possibilité de retirer un souvenir sont des exigences de sécurité, pas seulement de confort.

---

## Notes de vérification et incertitudes

- **Préprints :** MemGPT (arXiv:2310.08560, v2 2024 ; aucune venue peer-reviewed identifiée dans OpenAlex en décembre 2026), GraphRAG (arXiv:2404.16130), Agentic RAG Survey (arXiv:2501.09136, v4 2026), CriticaLLM (arXiv:2610.21525, octobre 2026).
- **Venues vérifiées :** RAG (NeurIPS 2020) ; Lost in the Middle (TACL 2024) ; MemoryBank (AAAI 2024) ; Generative Agents (UIST 2023) ; LoCoMo (ACL 2024 long) ; LongMemEval (ICLR 2025) ; A-MEM (NeurIPS 2025) ; Mem0 (ECAI 2025, IOS Press FAIA 413, p. 2993–3000) ; HippoRAG (NeurIPS 2024) ; SEEM (ACL 2026 long, p. 6125–6141) ; Character-LLM (EMNLP 2023) ; RoleLLM (Findings of ACL 2024) ; InCharacter (ACL 2024 long) ; CharacterEval (ACL 2024 long) ; CALYPSO (AIIDE 2023) ; D&D (EMNLP 2022) ; Mary (EACL 2026 long, p. 5958–5970) ; Zhang et al. (ACM TOIS 43(6), 2025, p. 1–47) ; RAGAS (EACL 2024 System Demonstrations, p. 150–158).
- **Années :** la colonne « Année » retient l'année de la venue quand elle existe, sinon celle du préprint ; les décalages arXiv/venue sont signalés dans les fiches (Lost in the Middle : arXiv 2023, TACL 2024).
- **Limite de la vérification :** `web_search` étant indisponible, aucune recherche plein texte n'a pu être faite ; les métadonnées viennent d'arXiv, d'OpenAlex, de l'ACL Anthology et d'IOS Press. Les résumés et chiffres cités sont ceux de ces pages.
