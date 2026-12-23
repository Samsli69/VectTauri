# Audit complet de VectTauri — 22/12/2026

État audité : `main`, commit `8b77f5d8`. Hôtes comparés : TauriTavern Canary `ab025138` (18/12) et SillyTavern 1.19.1 et 1.20.1. Aucun code n'a été modifié.

Suite de l'[état des lieux du 20/12](etat-des-lieux-2026-12-20.md) et de l'[audit des bugs du 20/12](bug-audit-2026-12-20.md). Le résumé est replié dans la [feuille de route](../HISTORIQUE-ET-ROADMAP.md), section 8.

## 1. L'essentiel en une page

**Verdict.** Le moteur est solide : 6 203 tests passent, et aucun rival relevé n'offre la même combinaison de recherche hybride, de lorebook choisi par un modèle et de banc de mesure. Les faiblesses sont ailleurs : le mode sans Qdrant est cassé en partie sous TauriTavern, l'installation est plus lourde que chez sept des huit rivaux les plus proches, et l'effet sur une vraie partie n'est toujours pas mesuré.

**Cinq défauts à corriger d'abord.** Quatre sont de petites corrections ; le deuxième demande un choix.

| | Défaut | Qui est touché |
|---|---|---|
| 1 | En mode Standard, supprimer ou remplacer un souvenir échoue sous TauriTavern | Mode Standard avec un profil Custom (choix d'origine), Ollama, llama.cpp ou vLLM |
| 2 | Un profil de connexion sans clé fait échouer les appels au modèle sous TauriTavern | Serveurs locaux sans clé, sauf Ollama en Text Completion |
| 3 | Une erreur du fournisseur est prise pour une réponse normale sous TauriTavern | Connexions manuelles OpenRouter, vLLM, Custom |
| 4 | Enregistrer une note Story State dont la première ligne est trop longue la vide, avec un message de succès | Story State activé (éteint par défaut) |
| 5 | Les rapports Recall Lab et LoreBase exportés contiennent les notes Story State de tous les chats | Qui partage un rapport |

**Trois idées qui changeraient le plus de choses.**

1. **Se passer de Qdrant sous TauriTavern.** L'application fournit depuis septembre une base locale (`api.db`, moteur TriviumDB) avec vecteurs, texte et relations. VectTauri ne l'utilise pas.
2. **Un premier lancement guidé**, avec un seul choix obligatoire et un premier souvenir visible.
3. **Voir la source, corriger, annuler.** C'est ce que les rivaux récents font mieux.

**Ce qui reste surtout à faire, c'est mesurer** : la partie réelle dans TauriTavern, des questions dont la réponse a changé, le coût d'une séance.

### Comment lire les preuves

- **Exécuté** : reproduit avec le vrai code de VectTauri, l'hôte étant simulé.
- **Lu** : établi en lisant les deux sources, sans exécution.
- **Rien n'a été observé dans TauriTavern lancé**, ni sur un Qdrant réel, ni avec un modèle payant. Les défauts 1 à 3 demandent donc une confirmation de quelques minutes dans l'application.

## 2. Contrôles exécutés

| Contrôle | Résultat |
|---|---|
| `npm test` (lint, code mort, doublons, imports, tests) | Réussi : 388 fichiers et 6 203 tests passés ; 1 fichier et 6 tests ignorés, faute du projet voisin `mvu-helper` |
| Couverture | 87,08 % instructions, 81,72 % branches, 91,82 % fonctions, 88,02 % lignes ; 48 planchers respectés |
| Contrats d'import avec SillyTavern 1.19.1 et 1.20.1 | Réussis |
| Contrat d'import avec le frontend TauriTavern | Réussi : 29 imports |
| Rejeu Chromium et rejeu WebKitGTK | Réussis |
| `npm audit` | 6 alertes, dont 2 critiques, toutes dans les outils de développement ; 0 dans ce qui est livré |

**Non contrôlé :** tests de bout en bout Playwright, état de la CI sur ce commit, temps de chargement réel (393 modules, environ 4,6 Mo de source, sans regroupement).

Modules les moins testés : `local-backups.js` (4 %), `story-arc-web.js` (9 %), `builtin-transport.js` (12,5 %), `settings-panel.js` (39 %).

Un contrat d'import vert ne garantit que les noms. Les défauts 1 à 3 sont des écarts de **comportement** qu'il ne peut pas voir.

## 3. Bugs

Deux origines, à ne pas confondre :

- **H1 à H3 et la section 3.4** viennent de la comparaison avec la source de TauriTavern. J'ai relu les deux côtés de H1 à H3, mais aucun second vérificateur ne les a contestés.
- **Les défauts A à D** viennent de quatre auditeurs : 30 constats, chacun revu par un vérificateur chargé de le réfuter. Les lignes sans numéro ont été trouvées en chemin.

Sur ces 30 constats : **aucun n'a été réfuté**, deux ne sont confirmés qu'en partie (B4, D7), et D7 double B3. Les vérificateurs ont en revanche ramené la plupart des « majeurs » à « mineurs », parce que les conditions sont rares.

Effort : **S** = quelques lignes et un test ; **M** = plusieurs fichiers ou un choix de conception ; **L** = chantier.

### 3.1 Majeurs

**H1. Suppression en mode Standard sous TauriTavern** — exécuté contre un faux hôte qui applique les règles lues dans le code Rust ; S.
[`builtin-similharity.js:797`](../../src/features/vector-backend/builtin-similharity.js) envoie seulement la collection, la source, le modèle et les empreintes. L'hôte répond « Unknown vector source » pour `custom`, et « apiUrl is required » pour Ollama, llama.cpp, vLLM et KoboldCPP. Le souvenir supprimé reste donc rappelable. Modifier un texte sur Ollama écrit la nouvelle version puis échoue sur l'ancienne, d'où un doublon (lu). Transformers et OpenRouter fonctionnent ; Qdrant n'est pas concerné.
*Correction :* sauter l'appel natif quand les vecteurs sont dans le magasin de VectTauri, transmettre `apiUrl` sinon, et tolérer un fichier déjà absent. **Corrigé le 22/12, après l'audit** ; reste à confirmer dans l'application. Restent deux défauts antérieurs, trouvés en vérifiant : l'hôte refuse toute nouvelle écriture KoboldCPP en Standard, faute de vecteurs dans la requête ; et après un changement de fournisseur ou d'adresse, les vecteurs supprimés restent chez l'hôte sous l'ancienne adresse. Leur texte n'est jamais rappelé, mais au retour à cette adresse ils peuvent prendre la place de souvenirs dans les résultats.

**H2. Profil sans clé enregistrée** — lu ; S à M.
VectTauri envoie l'identifiant `vectfox-no-key` pour que SillyTavern n'envoie aucune clé ([`connection-profiles.js:20`](../../src/sillytavern/connection-profiles.js)). TauriTavern traite un identifiant inconnu comme une erreur, pour la source Custom en Chat Completion et pour tous les serveurs Text Completion sauf Ollama. **Message corrigé le 22/12, après l'audit** : l'appel échoue toujours, mais l'alerte dit d'enregistrer une clé, factice si le serveur n'en demande pas. Envoyer sans clé demanderait le champ `reverse_proxy` ou une exception à la sentinelle, que `tests/credential-safety.test.js` interdit.
*Attention :* retirer l'identifiant enverrait la clé active à ce serveur, ce que la sentinelle évite. Il faut un secret volontairement vide, ou un message qui demande une clé factice.

**H3. Erreur du fournisseur prise pour une réponse** — forme de réponse passée au vrai code, reste lu ; S. **Corrigé le 22/12, après l'audit**, dans `llm-provider-call.js` ; reste à confirmer dans l'application.
Sans `type: 'quiet'` dans la requête, l'hôte répond HTTP 200 avec le texte « [API Error] » et une fin normale. Les profils l'ont d'office, la voie manuelle non ([`llm-provider-call.js:489`](../../src/features/llm-provider/llm-provider-call.js)). « Test connection » peut réussir avec une clé refusée, et une clé invalide relance l'extraction fenêtre après fenêtre.
*Correction :* envoyer `type: 'quiet'` et refuser tout identifiant `tauritavern-error-`. Cela ne suffit pas : l'échec arrive alors en HTTP 502, que le test actuel des codes 401 et 403 ne reconnaît pas. Il faut aussi lire le message pour repérer une clé refusée et arrêter l'extraction.

**C2. Note Story State vidée** — exécuté avec le vrai panneau ; S. **Corrigé le 22/12, après l'audit** : Save refuse une note trop longue et garde le texte dans la boîte.
Si la première ligne dépasse « Max note characters » (2 000), la note enregistrée est vide et le message dit « saved ». Si une ligne de trop est ajoutée à la fin, elle disparaît sans avertissement. À la mise à jour suivante, l'ancienne note est perdue, Undo compris.
*Correction :* dans le bouton Save ([`settings-panel.js:1865`](../../src/features/settings-panel/settings-panel.js)), refuser, garder le texte dans la boîte, afficher la longueur et la limite.

**D3. Rapports exportés trop bavards** — exécuté ; S.
[`lab-report.js:148`](../../src/shared/lab-report.js) retire cinq clés, mais laisse les notes Story State de tous les chats, les livres LoreBase et les anciens noms de personnages. Les clés d'API sont bien masquées. L'empreinte des réglages change aussi quand seule une note change, ce qui fausse les comparaisons.
*Correction :* n'exporter qu'une liste de réglages autorisés, ou compléter les exclusions. **Corrigé le 22/12, après l'audit** : les réglages structurés sont exclus par défaut, et les clés des réglages du profil B sont masquées.

### 3.2 Mineurs, mais avec perte de données possible

À corriger juste après les majeurs.

| | Défaut | Condition | Où | Effort |
|---|---|---|---|---|
| A1 | Un fork écrit dans le chat ouvert au moment du clic ; un Stop efface alors toute la collection de ce chat. **Corrigé le 22/12, après l'audit.** | Fermer le panneau et changer de chat pendant la recherche du parent | `eventbase-fork.js:168` | S |
| B2 | Verrous et épingles effacés ; la collection commune apparaît comme une ligne supprimable. **Corrigé le 22/12, après l'audit.** | Collection commune désactivée, et lecture des locataires Qdrant en échec | `collection-loader.js:685` | S |
| A2 | Les épingles Core Facts et les liens `updates` passent au premier événement de la fenêtre relue | Message édité, « Read again » ou Compact, avec ces options actives | `eventbase-window-replacement-core.js:112` | M |
| C1 | Texte retouché pendant une réécriture Entity-Lore perdu | « Rewrite anyway » ou « Catch up anyway » en cours | `entity-lore.js:1179` | S |
| C3 | Une entrée personnelle prise pour la fiche d'un personnage supprimé, puis réécrite ou effacée | Suppression puis création dans le même livre, sans passage entre les deux | `entity-lore.js:386` | M |
| B4 | Export incomplet non signalé (confirmé en partie) | Lecture du magasin TauriTavern en échec deux fois de suite | `builtin-store.js:244` | M |
| B5 | Une suppression ratée efface quand même verrous et épingles ; une collection retirée n'est pas réessayée malgré la promesse. **Corrigé le 22/12, après l'audit.** | Qdrant arrêté pendant la suppression | `collection-loader.js:322` | S |

### 3.3 Autres défauts mineurs

**Coût et mémoire**

| | Défaut | Où | Effort |
|---|---|---|---|
| A3 | Changer de chat pendant un fork active l'auto-sync de l'autre chat et le verrouille dans la branche. **Corrigé le 22/12, après l'audit.** | `settings-panel.js:436` | S |
| A4 | Supprimer tous les événements fait tout relire et repayer au prochain « Catch up » | `eventbase-workflow.js:348` | S |
| A5 | Après un fork, les fenêtres sans événement du parent sont repayées ; l'estimation annonce 11 appels pour 14 fenêtres non lues | `eventbase-fork-core.js:160`, `settings-panel.js:487` | S |
| A7 | Lien `updates` perdu de l'index s'il est réécrit pendant le premier listage, jusqu'au rechargement | `eventbase-subject-index.js:212` | S |
| C5 | Note Story State écartée puis repayée après un renommage, en groupe | `story-state-history.js:63` | M |
| — | La balise `<planning>` seule n'est jamais nettoyée : un plan du modèle peut devenir un faux souvenir. **Corrigé le 22/12, après l'audit.** | `text-cleaning.js:25` | S |

**LoreBase**

| | Défaut | Où | Effort |
|---|---|---|---|
| C6 | Une entrée créée au numéro d'une entrée supprimée hérite de sa sélection et de son épingle, et perd ses mots-clés SillyTavern | `lorebase-storage.js:191`, `lorebase-delivery-core.js:160` | M |
| — | Créée dans les 2 secondes, elle hérite aussi des clés et de la description | `lorebase-keys.js:450` | S |
| C4 | « Carry over » ne garde que les envois du dernier membre qui répond en groupe | `lorebase-extras-core.js:106` | S |
| C7 | Un « Try a pick » fini après un changement de chat est rangé dans le mauvais chat | `lorebase-tester.js:81` | S |
| C8 | Les étiquettes du banc alourdissent le fichier du chat, jusqu'à environ 2 Mo | `lorebase-bench-labels-core.js:41` | S |
| — | SillyTavern 1.20 change le format des filtres du World Info : une entrée filtrée par personnage est mal conseillée. Sans effet tant que TauriTavern suit la 1.19.1 | `lorebase-selection-core.js:107` | S |

**Stockage et affichage**

| | Défaut | Où | Effort |
|---|---|---|---|
| B1 | Après bascule de « One shared collection », la suppression d'une ancienne collection annonce un succès sans rien effacer dans Qdrant, et efface ses verrous et réglages ; elle revient au balayage suivant. **Corrigé le 22/12, après l'audit** : la suppression vise les deux emplacements. | `collection-loader.js:1227` | M |
| B3, D7 | Un export peut dépasser la limite d'import de 400 Mio sans avertissement : vers 4 600 souvenirs en 4 096 dimensions, 17 500 en 1 024 | `collection-export.js:432` | S |
| B6 | Un mot-clé contenant `]` empile des suffixes, jusque dans les fils ouverts lors d'une édition | `stored-chunk.js:8` | S |
| B7 | Les fusions de noms refusées ne sont pas exportées | `collection-export.js:372` | S |
| A6 | Reçu de mémoire affiché sous une image générée | `memory-receipt.js:17` | S |
| D8 | « Progress » reste figé après un import annulé | `database-browser.js:456` | S |

**Sécurité** — aucun chemin de vol de clé trouvé.

| | Défaut | Où | Effort |
|---|---|---|---|
| D1 | Un texte fabriqué gèle l'interface : 4 Ko donnent 0,65 s sous WebKitGTK, 8 Ko donnent 5,2 s. Un texte ordinaire reste sous 17 ms | `text-cleaning.js:36` | S |
| D2 | Les macros contenues dans un événement importé sont exécutées. Une carte ou un lorebook peut déjà le faire | `eventbase-workflow.js:1768` | S |
| D4 | Un événement peut fermer la balise de mémoire et imiter ses lignes | bloc mémoire | S |
| D5 | Contournement de la protection contre les motifs de nettoyage lents, par import manuel ; limite déjà connue | `text-cleaning.js` | M |
| D6 | « Copy report » peut copier une clé qu'un autre code a écrite dans la console | `diagnostics-dialog.js` | S |

### 3.4 Autres écarts avec TauriTavern

Tous établis par lecture des deux sources.

- **Repli Qdrant mort.** `window.__TAURITAVERN__.http.fetch` n'existe pas (`builtin-qdrant.js:151`). La route native `/proxy/<url>` peut le remplacer et servir les serveurs qui refusent les appels depuis une page.
- **Double coût en Standard.** Importer ou forker recalcule tous les embeddings : l'hôte ignore les vecteurs fournis, sauf pour WebLLM et KoboldCPP.
- **KoboldCPP en Standard ne peut pas indexer.**
- **Noms longs.** Au-delà d'environ 54 caractères latins ou 18 caractères chinois pour la persona et le personnage réunis, le nom de dossier dépasse 255 octets et l'indexation échoue.
- **Délai dépassé mal reconnu.** L'hôte renvoie toujours `AbortError`, jamais `TimeoutError`.
- **Enregistrement d'une clé.** L'hôte lève une erreur là où VectTauri attend `null`.
- **Copies de clés en clair.** Celles de Qdrant, OpenRouter et Jev partent dans l'archive complète, et peut-être dans la synchronisation. À dire près des champs de clé.
- **Mise à jour automatique.** L'hôte prend la tête de la branche suivie : mieux vaut publier depuis une branche stable.

### 3.5 Déjà connus et toujours ouverts

- Supprimer un souvenir à la main laisse des liens `updates` orphelins (`eventbase-event-edits.js:267`).
- Activer la collection commune Qdrant n'avertit pas que les anciennes ne seront plus lues (`settings-panel.js:1161`).
- Statistiques de mots limitées à 10 000 morceaux, sans le dire (`corpus-stats.js:107`).
- Réessais empilés à l'insertion : 3 fois 4, plus une requête doublée.
- Refus de purge oublié au rechargement (`eventbase-store.js:680`).

### 3.6 Trouvés en corrigeant A1, A3, B2 et B5

Corrigés avec eux : changer de chat pendant la question « Catch up now » lançait la lecture payante de l'autre chat ; pendant « Which collection should this chat use? », la collection était verrouillée dans l'autre chat.

Encore ouverts, tous rares :

- Un fork arrêté ou en échec efface toute la collection visée, y compris des événements qu'elle contiendrait déjà sans être listée (`eventbase-fork.js`).
- Renommer la branche pendant la copie laisse le verrou sur l'ancien nom.
- Éteindre l'auto-sync puis changer de chat aussitôt peut éteindre celui de l'autre chat.

## 4. Concurrence

Une trentaine de produits comparés d'après leur documentation, leurs tickets et parfois leur source. **Aucun n'a été installé.** « Non vu » ne veut pas dire « absent ».

### 4.1 Position

| Sujet | VectTauri | Qui fait mieux |
|---|---|---|
| Recherche des souvenirs | **En avance** : sens et mots fusionnés, StoryArc, Agent Mode | — |
| Lorebook choisi par un modèle | **En avance** : épingles, report, banc étiqueté | VectFox a en plus un délai réglable |
| Mesure de la qualité | **Seul** à offrir un vrai banc parmi les huit plus proches | — |
| Dépenses | **En avance** : plafonds, usage par modèle | — |
| Branches et suppressions | **En avance** | — |
| Installation | **En retard** : dix étapes, Qdrant par défaut | Summaryception, Memory Books, Qvink : une adresse à coller |
| Premier lancement guidé | **Absent** | CharMemory, ST-WikiCore |
| Retour au message source | **En retard** : empreintes stockées, rien d'affiché | ST-WikiCore, LittleWhiteBox, MemoryLoom |
| Valider et annuler | **En retard** | ST-WikiCore, LittleWhiteBox, Bakemono |
| Continuer dans un nouveau chat | **Manuel** | Continuity Memory, Smart Memory |
| Secrets strictement séparés | **Indices seulement** | ST-WikiCore, Smart Memory, Chronicler |
| Contrôle de cohérence d'une réponse | **Absent** | Smart Memory |

### 4.2 Ce qui a bougé

- **TauriTavern 2.3 à 2.5** : base locale pour les extensions, agent natif, outils déclarables par une extension.
- **Des rivaux visent TauriTavern** : [UnbirthDB](https://github.com/shuiyue-cmyk/shujuku-rebuild), qui lui est réservé, et [ST-WikiCore](https://github.com/Nanoda16/st-wikicore), compatible mobile. Tous deux fonctionnent sans serveur.
- **L'extension la plus étoilée** est [st-memory-enhancement](https://github.com/muyoou/st-memory-enhancement) (1 580 étoiles), fondée sur des tableaux modifiables. Voir et corriger semble compter plus que l'algorithme.
- **VectFox 4.1.28 et 4.1.29** : délai LoreBase réglable. Comparaison seulement, sans reprise de code.

### 4.3 Plaintes à retenir

| Plainte chez un rival | Leçon pour VectTauri |
|---|---|
| Une lecture ratée efface les réglages ([Memory Books #87](https://github.com/aikohanasaki/SillyTavern-MemoryBooks/issues/87)) | Ne jamais traiter une erreur de lecture comme « vide » : c'est B2 et B4 |
| Souvenirs mélangés entre histoires d'une même carte ([Smart Memory #6](https://github.com/senjinthedragon/Smart-Memory/issues/6)) | Une mémoire partagée doit être séparée par défaut |
| LoreBase abandonne après 30 s avec un modèle local ([VectFox #39](https://github.com/KritBlade/VectFox/issues/39)) | Rendre le délai réglable |
| Cache de prompt tombé à 49 % ([Summaryception #36](https://github.com/Lodactio/Extension-Summaryception/issues/36)) | Garder la position actuelle du bloc |

**Licences.** Reprendre les idées, pas le code : plusieurs dépôts n'ont pas de licence visible, et celle d'Epistemic GraphRAG interdit son usage par Claude.

## 5. Articles de recherche

22 articles nouveaux par rapport à la [bibliographie](bibliographie-llm-rp.md). **Aucun n'a été lu en entier** : passages ciblés, ou résumé seul. Presque tous portent sur des assistants en anglais. Leurs gains sont des hypothèses à tester ici.

### 5.1 Ceux qui changent une décision

| Article | Résultat annoncé | Conséquence pour VectTauri |
|---|---|---|
| [Fusion lexicale et dense](https://arxiv.org/abs/2606.04194) | Sur LoCoMo, 9 à 17 points de Hit@1 de plus que le sens seul, mais 0,752 contre 0,718 face à RRF ; peu de gain sur LongMemEval | Avec Qdrant, BM25 choisit les candidats puis disparaît du score final. Tester un poids lexical, à 0 par défaut |
| [The Price of Scale](https://arxiv.org/abs/2610.34507) | Un seuil fixe passe de 5 % à plus de 84 % de fausses alertes quand la mémoire passe de 8 à 2 048 souvenirs | Ne pas livrer « rien de pertinent » avec un seuil fixe |
| [LycheeMemory V2](https://arxiv.org/abs/2608.12990) | Des fenêtres fixes plus larges coûtent près de 5 fois moins de jetons que tour par tour (175 K contre 850 K), à exactitude presque égale (82,4 % contre 81,9 %). « Tour par tour » n'est pas la fenêtre de 2 messages de VectTauri | Tester des fenêtres de 4 et 6 messages au lieu de 2, pour le coût et non pour la qualité |
| [EvalMem](https://arxiv.org/abs/2609.22231) | Séparer les échecs d'écriture, de recherche et de réponse | Donner une cause à chaque souvenir manqué dans Recall Lab |
| [Memora](https://aclanthology.org/2026.findings-acl.1337/) | Les agents réutilisent souvent des souvenirs périmés | Aucune des 74 questions réelles (v3, v4, v5) ne teste ce cas |
| [Empoisonnement de mémoire](https://arxiv.org/abs/2606.04329) | Les défenses habituelles ne couvrent pas la mémoire | Traiter une collection importée comme non fiable (D2, D4) |

### 5.2 Pistes secondaires

- **Détails perdus** ([2603.02473](https://arxiv.org/abs/2603.02473)) : secours par mots exacts dans les messages bruts. **Fait le 23/12/2026** : interrupteur **Quote exact words**, voir [eventbase.md](../features/eventbase.md).
- **Tri par Jev** ([2609.34227](https://arxiv.org/abs/2609.34227)) : un appel pour écarter les souvenirs hors sujet ; il réduit cependant l'abstention correcte.
- **Vue passée ou présente** ([2607.01935](https://arxiv.org/abs/2607.01935)) : garder l'ancien fait quand la question vise le passé. **Vérifié le 23/12, après l'audit** : l'ancien fait est déjà gardé et marqué. Corrigé : une rumeur ne remplace plus un fait, et le nouveau fait dit ce qu'il a changé quand le budget coupe l'ancien.
- **Croyances passées** ([2603.14646](https://arxiv.org/abs/2603.14646)) : écrire « X l'ignorait jusqu'au message N ». **Fait le 23/12, après l'audit**, sous la forme « Informed later: X (msg N) » : les données prouvent la confidence, pas l'ignorance d'avant.
- **Qui a dit quoi** ([2602.01313](https://arxiv.org/abs/2602.01313)) : garder la source d'un ouï-dire. **En partie, le 23/12, après l'audit** : un ouï-dire privé ou récent est signalé comme non confirmé. Pas de champ pour la source, que le résumé est déjà censé dire.
- **Amorce et paiement** ([2601.07033](https://arxiv.org/abs/2601.07033)) : un déclencheur facultatif sur un fil ouvert. **Écarté le 23/12** : une entrée de lorebook au nom du personnage le fait déjà. Corrigé : un fil ou une date que le joueur nomme n'est plus perdu quand StoryArc garde son bloc.
- **Notes réécrites en chaîne** ([2606.27472](https://arxiv.org/abs/2606.27472)) : reconstruire parfois Story State depuis les événements.
- **Omissions à l'extraction** ([2511.03506](https://arxiv.org/abs/2511.03506)) : relire 30 événements à côté de leurs messages.
- **Graphes** ([2601.01280](https://arxiv.org/abs/2601.01280)) : gain incertain, donc pas de graphe complet.
- **Contexte long** ([2603.04814](https://arxiv.org/abs/2603.04814)) : ne rien rechercher quand tout le chat est déjà visible. **Écarté le 23/12** : aucun signal sûr. Corrigé : « Skip visible events » plus grand que le chat était sans effet avec « Re-rank in Qdrant ».
- **Juges automatiques** ([2508.10014](https://arxiv.org/abs/2508.10014)) : vérifier qu'un juge reconnaît qui parle avant de s'y fier.
- **Requêtes réécrites** ([2603.13301](https://arxiv.org/abs/2603.13301)) : écarter une requête du planificateur sans aucun mot de la scène. **Écarté le 23/12** : il est fait pour remplacer « ton père » par un nom, donc de bonnes requêtes seraient perdues.
- **Cache de prompt** ([2601.06007](https://arxiv.org/abs/2601.06007)) : ne pas réordonner les souvenirs.
- **Embeddings locaux** ([2607.25180](https://arxiv.org/abs/2607.25180)) : modèle multilingue de 124 Mio, faible en chinois sur les longs textes.
- **Jeux de questions publics** : ZH-4O ([2509.11860](https://arxiv.org/abs/2509.11860)), longs jeux de rôle en chinois, et MemGround ([2604.14158](https://arxiv.org/abs/2604.14158)), qui contient un scénario de jeu sur table. Ils éviteraient de mesurer sur une partie personnelle ; licences à vérifier.

**Bibliographie à corriger :** l'en-tête annonce 7 travaux de 2025–2026 pour 8 dans la table, le gain de 15,2 points de MemRole vaut pour le modèle 32B, trois articles y sont cités sans leur vrai titre (dont [ConStory-Bench](https://arxiv.org/abs/2603.05890)), et la phrase « aucun benchmark public » de campagne ou à plusieurs personnages est à nuancer avec MemGround et EverMemBench ([2602.01313](https://arxiv.org/abs/2602.01313)).

**Limite :** aucun banc de mémoire longue en jeu de rôle français n'a été trouvé.

## 6. Ce qui reste à faire

### 6.1 Mesures — le retard principal

| Mesure | État |
|---|---|
| Partie réelle dans TauriTavern, avec et sans mémoire | [Guide prêt](runbook-rp-ab-2026-12-20.md), aucun résultat |
| Questions dont la réponse a changé | 0 sur les jeux réels ; seul le jeu fictif en a 7 |
| Deux extractions comparées sur la même partie | Outil livré, jamais utilisé en vrai |
| Coût d'une séance type | Compteurs présents, aucun relevé |
| StoryArc, Agent Mode, réponse finale | Hors de Recall Lab |
| Vitesse du stockage dans TauriTavern | Protocole en section 4 de la feuille de route, jamais déroulé |
| LoreBase sur de vraies scènes | Banc livré, aucun résultat |

Recall Lab ne sait pas non plus exprimer une question **sans réponse** : il exige au moins un souvenir attendu.

### 6.2 Produit

- **Pas commencé :** accueil guidé ; signal « rien de pertinent » ; boutons sur chaque message ; citation courte ; détecteur de rupture du cache ; recherche sans accents ; audit d'extraction ; éditeur de jeux de questions.
- **En partie :** mode simple et préréglages ; correction d'un souvenir ; fils ouverts actionnables ; qui sait quoi ; mémoire d'une branche ; reçu détaillé ; coût par chat et par réponse ; export d'un brief pour le meneur ; mémoire partagée ; contrôle de cohérence.
- **Livré depuis le 20/12 :** « Where were we? », reçu de mémoire, lecture des `updates`, banc LoreBase, report et second passage, suggestions de fusion.

### 6.3 Documentation et ménage

- La feuille de route dit encore ouverts quatre points corrigés : filtre natif sans importance, réécriture du texte, apostrophes et tirets, adresse e2e. « Where were we? » et le reçu y restent « à faire ».
- `search.md` annonce « cosinus × RRF » pour le tri JavaScript sur Qdrant ; le code utilise le cosinus seul.
- `README.md:1020` annonce la parité avec Similharity 4.0.0, `README.md:1365` avec la 4.0.5.
- Les README japonais, coréen et chinois décrivent encore VectFox, avec la mauvaise licence.
- Code sans effet : `protect: 5` et `rrfScoreScale`.
- Branches sans contenu manquant dans `main` : `feat/audit-phase0-20261212`, `feat/lot-b-bugfixes`, `fix/audit-20261221`, `updates-recall-clean`. À supprimer seulement avec l'accord du propriétaire.
- Les jeux de questions personnels sont exclus de git : ils n'ont donc **aucune sauvegarde**.
- Les fichiers `recall-lab-*-results-*.json` sont suivis par git : décider lesquels doivent le rester. Les retirer de `main` ne les retire pas de l'historique.

## 7. Idées à implémenter, classées

Classement selon le gain pour le joueur, la preuve disponible et l'effort. « Nouveau » : absent de la feuille de route. « Repriorisé » : déjà prévu, avec un argument de plus.

### 7.1 Les huit premières

**1. Mémoire sans Qdrant, sur la base locale de TauriTavern** — nouveau ; L, prototype M.
- *Problème :* Qdrant est le plus gros obstacle à l'installation, et StoryArc, LoreBase, Entity-Lore et Agent Mode en dépendent.
- *Preuve :* [`api.db`](https://github.com/Darkatse/TauriTavern/blob/main/docs/API/Database.md) offre vecteurs, BM25, filtres et relations. Les données suivent l'application.
- *Comment :* un troisième backend derrière `backend-interface.js`, d'abord pour EventBase seul, Qdrant restant disponible.
- *Coût :* aucun appel de modèle. Limites documentées : une dimension par base, index texte à savoir reconstruire.
- *Portée :* TauriTavern seulement. SillyTavern n'a pas cette base : Qdrant y reste nécessaire pour ces fonctions.
- *Réussite :* rappel au moins égal à Qdrant sur v3, v4 et v5, et recherche assez rapide sur 2 000 souvenirs. Abandon sinon.

**2. Premier souvenir guidé et mode simple** — repriorisé ; M.
- *Problème :* neuf pages et dix étapes avant le premier effet visible.
- *Preuve :* CharMemory et ST-WikiCore ont un assistant ; Cairn n'exige qu'un réglage.
- *Comment :* connexion, test, lecture du chat, premier rappel affiché ; trois préréglages réversibles (économe, équilibré, complet) ; un voyant avec la prochaine action.
- *Coût :* celui de l'extraction, annoncé avant.
- *Réussite :* un nouvel utilisateur voit un souvenir revenir en moins de 10 minutes.

**3. Voir la source, corriger, annuler** — repriorisé ; M.
- *Problème :* un souvenir faux se modifie, mais on ne voit pas d'où il vient et la suppression est définitive.
- *Preuve :* point fort de quatre rivaux récents ; demande explicite chez [CharMemory](https://github.com/bal-spec/sillytavern-character-memory/issues/31).
- *Comment :* « voir les messages » d'après les empreintes déjà stockées, « remplacé par » qui écrit un lien `updates`, annulation de la dernière extraction. Corrige au passage les liens orphelins.
- *Coût :* aucun appel.
- *Réussite :* du reçu au message source en deux clics ; toute suppression annulable pendant la séance.

**4. Continuer dans un nouveau chat, et dialogue de branche** — repriorisé ; M.
- *Problème :* reprendre une campagne dans un nouveau chat demande de verrouiller la collection à la main.
- *Preuve :* fonction phare de Continuity Memory ; plainte [VectFox #21](https://github.com/KritBlade/VectFox/issues/21).
- *Comment :* une question à l'ouverture (reprendre, copier ou repartir de zéro), puis « Where were we? ». Corriger A1 et A3 avant.
- *Coût :* aucun appel pour partager ; embeddings refaits en Standard pour copier.
- *Réussite :* reprise en une question, sans mélange entre histoires.

**5. Fenêtres d'extraction plus grandes** — repriorisé ; S, aucun code.
- *Problème :* la consigne fixe est repayée tous les 2 messages. C'est probablement le plus gros levier de coût.
- *Preuve :* LycheeMemory V2, à confirmer ici.
- *Comment :* deux copies, 2 contre 6 messages, comparées dans Recall Lab.
- *Coût :* deux extractions payantes d'un même chat.
- *Réussite :* au moins 30 % de jetons d'entrée en moins, et au plus 2 questions perdues sur 74.

**6. Un Recall Lab qui explique ses échecs** — nouveau en partie ; M.
- *Problème :* on sait qu'un souvenir manque, pas pourquoi.
- *Comment :* cause de chaque échec (jamais extrait, non trouvé, mal classé, doublon, coupé par le budget), questions sans réponse, 15 questions à réponse changée, création d'une question depuis un rappel raté.
- *Coût :* aucun appel pour les causes.
- *Réussite :* moins de 20 % d'échecs « cause inconnue ».

**7. Outils de mémoire pour l'agent de TauriTavern** — nouveau ; S à M.
- *Problème :* l'agent natif ne peut pas interroger la mémoire à la demande.
- *Preuve :* `api.agent.tools.register` ; [demande voisine chez l'hôte](https://github.com/Darkatse/TauriTavern/issues/281).
- *Comment :* « chercher dans la mémoire » et « où en étions-nous ? », en lecture seule, branchés sur l'API publique existante.
- *Coût :* seulement les appels décidés par l'agent.
- *Réussite :* l'agent retrouve un fait hors contexte dans 8 scènes sur 10.

**8. Garder les mots exacts dans le classement final** — nouveau ; S.
- *Problème :* un nom rare trouvé par BM25 perd son avantage au tri final sur Qdrant.
- *Preuve :* fusion lexicale et dense, à confirmer.
- *Comment :* un poids lexical à 0 par défaut dans `eventbase-retrieval.js`.
- *Coût :* aucun appel, latence négligeable attendue.
- *Réussite :* au moins 3 questions complètes de plus que le tri natif sur 74, sans plus de souvenirs interdits. Abandon sinon.

### 7.2 Gains rapides

- **Délai LoreBase réglable**, pour les modèles locaux lents (S).
- **Contrats de comportement TauriTavern en CI** : erreur en 200, clé inconnue, source `custom`, délai dépassé (S à M). C'est ce qui aurait révélé les défauts 1 à 3.
- **Avertir si Vector Storage et VectTauri sont actifs ensemble** : le même passé peut être injecté deux fois (S).
- **Story State sans appel inutile** quand aucun événement nouveau n'existe (S).
- **Export Markdown** d'un brief de séance (S).
- **Ne pas rechercher** quand tout le chat tient dans le contexte (S, à mesurer).

### 7.3 Ensuite

- Fils ouverts à résoudre, masquer ou relancer, puis déclencheur facultatif (M).
- Mode strict par personnage dans un groupe à locuteur connu, avec la raison affichée (L). Sans promesse d'étanchéité : le chat brut reste visible.
- Contrôle de cohérence de la dernière réponse, à la demande (L, un appel).
- Coût par réponse et par campagne, puis plafond par fonction (M).
- Embeddings locaux de l'hôte comme choix sans clé (M).
- Reçu conservé pour les réponses passées, avec fils et lore (M).
- Recherche insensible aux accents (M, réindexation).

### 7.4 À ne pas faire

Décisions de la feuille de route confirmées par cet audit :

- suivi d'état chiffré interne ;
- résumés récursifs qui remplacent les événements ;
- tri par cross-encoder activé par défaut ;
- oubli par suppression ;
- tirage aléatoire de souvenirs ;
- graphe complet.

Proposition à y ajouter : **pas de seuil fixe** pour annoncer « rien de pertinent ».

## 8. Ordre proposé

1. **Confirmer et corriger les cinq majeurs.** Essai de H1, H2 et H3 dans TauriTavern sur une collection jetable, puis un test par correction.
2. **Fermer les pertes de données** : A1 et A3 ensemble, B2, A2, C1, B5, puis `updates` orphelins.
3. **Ajouter les contrats TauriTavern à la CI** et rendre le délai LoreBase réglable.
4. **Mesurer** : fenêtres de 6 messages, questions à réponse changée, une séance réelle avec son coût.
5. **Prototyper `api.db`** et décider sur chiffres.
6. **Construire l'accueil guidé** sur le backend retenu, puis source et annulation, puis le nouveau chat.

L'accueil vient après le prototype, car l'étape « stockage » en dépend sous TauriTavern. Le reste du parcours (connexion, test, lecture, premier rappel) sert dans les deux cas, et l'étape Qdrant reste utile sous SillyTavern.

## 9. Limites de cet audit

- L'hôte est simulé dans toutes les reproductions. TauriTavern n'a pas été lancé, pour ne pas toucher aux campagnes réelles.
- Le Qdrant réel n'a été ni lu ni modifié ; aucun appel payant n'a été fait.
- Le code n'a pas été relu ligne à ligne. L'audit a visé les zones récentes ou à risque : fork, remplacements, stockage, lore, sécurité.
- La version installée de TauriTavern (canary du 10/12) est un peu plus ancienne que la source lue.
- Reddit et Discord n'ont pas été consultés : les plaintes viennent surtout de GitHub.
- Android et iOS n'ont pas été examinés.
