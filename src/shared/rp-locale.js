// Only static UI labels. Never translate model names, user data or generated prompts.
const french = new Map(Object.entries({
    'Strict isolation pauses StoryArc, Agent Mode, recaps, pins, Story State and ghosting.': 'L’isolation suspend StoryArc, l’agent, les résumés, les faits épinglés, l’état du récit et le masquage.',
    Context: 'Contexte',
    General: 'Général', Action: 'Actions', Core: 'Réglages', Memory: 'Mémoire', ChatHistory: 'Historique',
    AutoSync: 'Synchro', WorldInfo: 'Univers', Retrieval: 'Recherche', AgentMode: 'Agent',
    Development: 'Développement', PublicAPI: 'API publique', Standard: 'Simple', Advanced: 'Avancé',
    Dark: 'Sombre', Light: 'Clair', 'Master switch': 'Activation', 'Enable VectFox': 'Activer VectFox',
    'Vectorize Content': 'Vectorisation', 'Vectorize content': 'Vectoriser', 'Sync chat': 'Synchroniser',
    'Database Browser': 'Base de données', 'Open browser': 'Explorer', 'Text Cleaning': 'Nettoyage du texte',
    'Edit patterns': 'Modifier les règles', Progress: 'Progression', 'Show progress': 'Voir la progression',
    Checks: 'Vérifications', Diagnostics: 'Diagnostic', 'Open Checks': 'Vérifier', 'Backend health': 'État du service',
    'Open Backend health': 'Voir l’état du service', 'Query Tester': 'Test de recherche', 'Test a query': 'Tester une requête',
    'Extraction timeout': 'Délai d’extraction', 'EventBase extraction': 'Extraction EventBase',
    'EventBase retrieval': 'Recherche EventBase', 'Shared memory budget': 'Budget mémoire partagé',
    'Adaptive memory budget': 'Budget mémoire adaptatif', 'Character evolution': 'Évolution des personnages',
    'Character state hints': 'État des personnages', 'Recall open threads': 'Rappeler les fils en suspens',
    'Automatic context profile': 'Profil de contexte automatique', 'Scene-based memory budget': 'Budget selon la scène',
    'Quote exact words': 'Citer les mots exacts',
    'Name something no memory holds, and the old message that says it is quoted.': 'Si aucun souvenir ne contient ce que tu nommes, citer l’ancien message qui en parle.',
    'Quote similar wording': 'Citer une formulation proche',
    'Recall by date': 'Rappel par date', 'Use Story State': 'Utiliser l’état du récit',
    'Preview memory before replies': 'Prévisualiser la mémoire avant les réponses',
    'Roleplay memory': 'Mémoire du jeu de rôle', 'Memory preferences for this installation.': 'Réglages de mémoire de cette installation.',
    'Memory tiers': 'Niveaux de mémoire', 'Consolidate overlapping memories': 'Regrouper les souvenirs identiques',
    'Sensory memory': 'Mémoire sensorielle', 'Strict branch isolation': 'Isolation stricte des branches',
    'Automatic local backup': 'Sauvegarde locale automatique', 'Local backups': 'Sauvegardes locales',
    'Back up now': 'Sauvegarder maintenant', 'Model routing and spending': 'Choix du modèle et dépenses',
    'Daily limit (USD)': 'Plafond quotidien (USD)', 'Monthly limit (USD)': 'Plafond mensuel (USD)',
    'Reserve per call (USD)': 'Réserve par appel (USD)', 'Short excerpt limit (characters)': 'Seuil des extraits courts (caractères)',
    'Short extraction profile': 'Profil pour les extraits courts', 'Check limits and usage': 'Vérifier les plafonds et la consommation',
    'Favor recent and important events. Keep lasting memories accessible.': 'Privilégier les faits récents ou importants et préserver les souvenirs durables.',
    'Combine verified copies in the prompt without editing stored events.': 'Regrouper les copies vérifiées dans le contexte sans modifier la base.',
    'Extract sensory details and habits alongside new events.': 'Extraire les sensations et habitudes des nouveaux événements.',
    'Exclude unverified memories, other chats and Story State from replies.': 'Exclure les souvenirs non vérifiés, les autres chats et l’état du récit.',
    'After sync, keep one unencrypted copy per collection on this device. At most hourly.': 'Après synchro, conserver une copie locale en clair par collection, au plus une fois par heure.',
    'Optional limits for VectTauri model calls, excluding embeddings and RP.': 'Plafonds facultatifs pour les appels de VectTauri, hors embeddings et RP.',
    'Choose a compatible model for short excerpts. Check its context and output limits.': 'Choisir un modèle compatible et vérifier ses limites de contexte et de sortie.',
    'Zero disables a limit. Set a conservative reserve. Actual charges can exceed it.': 'Zéro désactive le plafond. Prévoir une marge, le coût réel peut dépasser la réserve.',
    'Unknown costs retain the reserve. Counters use UTC and local device storage.': 'Coût inconnu, réserve conservée. Compteurs locaux en UTC.',
    'Review story': 'Examiner le récit', 'Check lorebooks': 'Vérifier les livres d’univers', 'Count block tokens': 'Compter les tokens par bloc',
    'Token history': 'Historique des tokens', 'Compare by meaning': 'Comparer le sens', 'Relationship note': 'Note de relation',
    Character: 'Personnage', 'Feels about': 'Envers', 'Load pair': 'Charger le duo', 'Relationship in one line': 'Relation en une ligne',
    'Save relationship': 'Enregistrer la relation', 'Remove relationship': 'Supprimer la relation',
    'Compare by meaning sends up to 8 memories and 16 World Info passages to your embedding provider. Charges may apply.': 'La comparaison envoie jusqu’à 8 souvenirs et 16 passages d’univers au fournisseur d’embeddings. Des frais sont possibles.',
    'Where were we?': 'Où en étions-nous ?', 'Latest events': 'Derniers événements', 'Open threads': 'Fils en suspens',
    'Current situation': 'Situation actuelle', 
    'Open a chat first.': 'Ouvrez d’abord un chat.', 'Reading the memory…': 'Lecture de la mémoire…',
    'No collection is in use in this chat. Choose one on the AutoSync page.': 'Aucune collection n’est utilisée dans ce chat. Choisissez-en une sur la page AutoSync.',
    'Several collections are locked to this chat. Keep one on the AutoSync page.': 'Plusieurs collections sont verrouillées sur ce chat. N’en gardez qu’une sur la page AutoSync.',
    'The collection of this chat is on another vector backend. Switch back on the Core page.': 'La collection de ce chat est sur un autre stockage vectoriel. Revenez-y sur la page Core.',
    'This collection is paused: replies do not read it.': 'Cette collection est en pause : les réponses ne la lisent pas.',
    'The chat changed while the memory was read.': 'Le chat a changé pendant la lecture de la mémoire.',
    'The memory could not be read.': 'La mémoire n’a pas pu être lue.', 'No memories yet in this chat.': 'Aucun souvenir dans ce chat pour l’instant.',
}));

export function localizePanel(root, language) {
    const labels = root.querySelectorAll('[data-i18n], .vfx-nav-group, .vfx-nav-item span, .vfx-nav-option span, .vfx-page-title, .vfx-switch-title, .vfx-switch-desc, .vfx-card-title, .vfx-card-desc, .vfx-action-title, .vfx-btn span');
    for (const label of labels) {
        if (label.childElementCount || label.closest('option, textarea, [contenteditable]')) continue;
        const key = label.dataset.vfxEnglish || label.textContent;
        if (!french.has(key)) continue;
        label.dataset.vfxEnglish = key;
        label.textContent = language === 'fr' ? french.get(key) : key;
    }
}
