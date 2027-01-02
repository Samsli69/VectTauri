# Diagrammes VectTauri — index, sources et validation

Audit statique du commit `301c129e` (VectTauri 2.0.0). Chaque diagramme existe en trois formes :

- `*.mmd` : source Mermaid (référence) ;
- `*.svg` : rendu vectoriel, lié dans les sections du rapport ;
- `*.png` : rendu bitmap, pour les outils qui n'affichent pas le SVG.

Les sections de rapport associées sont [`03-architecture-et-diagrammes.md`](../sections/03-architecture-et-diagrammes.md) et [`10-donnees-merise.md`](../sections/10-donnees-merise.md).

## Index

| # | Diagramme | Source | Rendu |
|---|---|---|---|
| 1 | C4 niveau 1 — contexte | [`c4-niveau1-contexte.mmd`](c4-niveau1-contexte.mmd) | [SVG](c4-niveau1-contexte.svg) · [PNG](c4-niveau1-contexte.png) |
| 2 | C4 niveau 2 — conteneurs | [`c4-niveau2-conteneurs.mmd`](c4-niveau2-conteneurs.mmd) | [SVG](c4-niveau2-conteneurs.svg) · [PNG](c4-niveau2-conteneurs.png) |
| 3 | C4 niveau 2 — chaîne IA | [`c4-niveau2-chaine-ia.mmd`](c4-niveau2-chaine-ia.mmd) | [SVG](c4-niveau2-chaine-ia.svg) · [PNG](c4-niveau2-chaine-ia.png) |
| 4 | C4 niveau 3 A — extraction | [`c4-niveau3-composants-extraction.mmd`](c4-niveau3-composants-extraction.mmd) | [SVG](c4-niveau3-composants-extraction.svg) · [PNG](c4-niveau3-composants-extraction.png) |
| 5 | C4 niveau 3 B — récupération / injection | [`c4-niveau3-composants-retrieval.mmd`](c4-niveau3-composants-retrieval.mmd) | [SVG](c4-niveau3-composants-retrieval.svg) · [PNG](c4-niveau3-composants-retrieval.png) |
| 6 | C4 niveau 3 C — LoreBase | [`c4-niveau3-composants-lorebase.mmd`](c4-niveau3-composants-lorebase.mmd) | [SVG](c4-niveau3-composants-lorebase.svg) · [PNG](c4-niveau3-composants-lorebase.png) |
| 7 | C4 niveau 3 D — mémoires dérivées | [`c4-niveau3-composants-derives.mmd`](c4-niveau3-composants-derives.mmd) | [SVG](c4-niveau3-composants-derives.svg) · [PNG](c4-niveau3-composants-derives.png) |
| 8 | Cas d'usage — mémoire conversationnelle | [`cas-utilisation-memoire-conversationnelle.mmd`](cas-utilisation-memoire-conversationnelle.mmd) | [SVG](cas-utilisation-memoire-conversationnelle.svg) · [PNG](cas-utilisation-memoire-conversationnelle.png) |
| 9 | Cas d'usage — LoreBase et évaluation | [`cas-utilisation-lorebase-evaluation.mmd`](cas-utilisation-lorebase-evaluation.mmd) | [SVG](cas-utilisation-lorebase-evaluation.svg) · [PNG](cas-utilisation-lorebase-evaluation.png) |
| 10 | Cas d'usage — exploitation et intégrations | [`cas-utilisation-exploitation-integrations.mmd`](cas-utilisation-exploitation-integrations.mmd) | [SVG](cas-utilisation-exploitation-integrations.svg) · [PNG](cas-utilisation-exploitation-integrations.png) |
| 11 | Séquence — réponse, retrieval et injection | [`sequence-reponse-retrieval-injection.mmd`](sequence-reponse-retrieval-injection.mmd) | [SVG](sequence-reponse-retrieval-injection.svg) · [PNG](sequence-reponse-retrieval-injection.png) |
| 12 | Séquence — extraction EventBase | [`sequence-extraction-eventbase.mmd`](sequence-extraction-eventbase.mmd) | [SVG](sequence-extraction-eventbase.svg) · [PNG](sequence-extraction-eventbase.png) |
| 13 | Séquence — Agent Mode | [`sequence-agent-mode.mmd`](sequence-agent-mode.mmd) | [SVG](sequence-agent-mode.svg) · [PNG](sequence-agent-mode.png) |
| 14 | Séquence — pick LoreBase | [`sequence-lorebase-pick.mmd`](sequence-lorebase-pick.mmd) | [SVG](sequence-lorebase-pick.svg) · [PNG](sequence-lorebase-pick.png) |
| 15 | Séquence — Living Lore | [`sequence-living-lore.mmd`](sequence-living-lore.mmd) | [SVG](sequence-living-lore.svg) · [PNG](sequence-living-lore.png) |
| 16 | Séquence — démarrage | [`sequence-demarrage.mmd`](sequence-demarrage.mmd) | [SVG](sequence-demarrage.svg) · [PNG](sequence-demarrage.png) |
| 17 | Merise — MCD 1/2 | [`merise-mcd-memoire-et-recit.mmd`](merise-mcd-memoire-et-recit.mmd) | [SVG](merise-mcd-memoire-et-recit.svg) · [PNG](merise-mcd-memoire-et-recit.png) |
| 18 | Merise — MCD 2/2 | [`merise-mcd-lorebase-et-lore-vivant.mmd`](merise-mcd-lorebase-et-lore-vivant.mmd) | [SVG](merise-mcd-lorebase-et-lore-vivant.svg) · [PNG](merise-mcd-lorebase-et-lore-vivant.png) |
| 19 | Merise — MLD 1/2 | [`merise-mld-memoire.mmd`](merise-mld-memoire.mmd) | [SVG](merise-mld-memoire.svg) · [PNG](merise-mld-memoire.png) |
| 20 | Merise — MLD 2/2 | [`merise-mld-lorebase.mmd`](merise-mld-lorebase.mmd) | [SVG](merise-mld-lorebase.svg) · [PNG](merise-mld-lorebase.png) |
| 21 | Merise — vues dérivées | [`merise-vues-derivees.mmd`](merise-vues-derivees.mmd) | [SVG](merise-vues-derivees.svg) · [PNG](merise-vues-derivees.png) |

## Sources C4 natives (non publiées comme images)

La syntaxe C4 native de Mermaid 11.12.2 est reconnue ; ces quatre sources sont conservées pour la traçabilité. Leur mise en page automatique superpose les libellés quand le graphe est dense, donc les images publiées sont les flowcharts C4 équivalents.

| Diagramme | Source native |
|---|---|
| C4 niveau 1 — contexte | [`native-c4/c4-niveau1-contexte.native.mmd`](native-c4/c4-niveau1-contexte.native.mmd) |
| C4 niveau 2 — conteneurs | [`native-c4/c4-niveau2-conteneurs.native.mmd`](native-c4/c4-niveau2-conteneurs.native.mmd) |
| C4 niveau 3 — EventBase et socle IA | [`native-c4/c4-niveau3-composants-eventbase-ia.native.mmd`](native-c4/c4-niveau3-composants-eventbase-ia.native.mmd) |
| C4 niveau 3 — LoreBase et dérivés | [`native-c4/c4-niveau3-composants-lorebase-derives.native.mmd`](native-c4/c4-niveau3-composants-lorebase-derives.native.mmd) |

## Conventions

- C4 en flowchart : sous-graphes = frontières, boîtes grises pointillées = systèmes externes, cylindres = stockage ; lire les flèches de l'appelant vers l'appelé.
- Cas d'usage : boîtes jaunes à pictogramme = acteurs ; stades bleus = cas ; `«include»` / `«extend»` en pointillés ; le joueur est l'acteur principal, les autres acteurs sont reliés seulement aux cas où leur participation est structurante.
- Merise : la couleur/stéréotype distingue référentiel hôte, donnée persistée, donnée embarquée, concept dérivé et donnée transitoire ; en MLD, `PK` / `FK` sont conceptuels et les relations pointillées correspondent à des listes JSON ou des référentiels hôtes, pas à des clés étrangères SQL.

## Validation

- Outil : Mermaid **11.12.2** exécuté localement via Playwright/Chromium. Pour chaque source `.mmd` principale : `mermaid.parse()` puis `mermaid.render()` ; le SVG est enregistré, puis converti en PNG.
- Résultat : **21 diagrammes principaux sur 21** parsés et rendus sans erreur ; **4 sources C4 natives sur 4** parsées sans erreur.
- Contrôle visuel : les PNG finaux ont été ouverts et inspectés. Les C4 natifs publiés initialement et le cas d'usage global unique ont été retirés parce que leur rendu était illisible ; les versions flowchart et les trois cas d'usage thématiques les remplacent. Les MCD sont très larges mais sans boîte dupliquée ni chevauchement après correction de style ; ils sont à lire en SVG/zoom.
- Reproduction : installer Mermaid 11.12.2 et Chromium, charger le bundle Mermaid puis appeler `mermaid.parse(source)` et `mermaid.render(id, source)` pour chaque `.mmd`, et convertir les SVG en PNG. Les commandes utilisées ne sont pas conservées dans le dépôt pour ne pas ajouter de dépendance ; aucun outil de rendu n'est requis pour lire le rapport, les SVG/PNG étant fournis.
