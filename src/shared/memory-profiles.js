// Only retrieval preferences belong to a profile. Never copy provider or collection settings.
export const memoryFields = [
    ['eventbase_retrieval_top_k', 'Events per reply', 32],
    ['eventbase_retrieval_min_importance', 'Minimum importance', 10],
    ['eventbase_context_profile', 'Automatic context profile'],
    ['eventbase_scene_budget', 'Scene-based budget'],
    ['eventbase_block_allocation', 'Split budget between blocks'],
    ['eventbase_state_hints', 'Character state hints'],
    ['eventbase_presence_hints', 'Presence hints'],
    ['eventbase_thread_recall', 'Recall open threads'],
    ['eventbase_date_recall', 'Recall by date'],
    ['eventbase_exact_quotes', 'Quote exact words'],
    ['eventbase_arc_compression', 'Compress older StoryArc events'],
];

export function memoryScopes(characters, books) {
    return [
        ...characters.map(c => ({ key: 'avatar:' + c.avatar, label: 'Character · ' + (c.name || c.avatar) + ' (' + c.avatar + ')' })),
        ...books.map(book => ({ key: 'book:' + book, label: 'World · ' + book })),
    ];
}

export function applyMemoryProfile(settings, characters, books) {
    const profiles = settings.eventbase_memory_profiles;
    if (!Array.isArray(profiles) || !profiles.length) return settings;
    // Between group turns no single character represents the scene.
    const scopes = memoryScopes(characters.length === 1 ? characters : [], books);
    for (const { key } of scopes) {
        const profile = profiles.find(row => row?.key === key);
        if (!profile) continue;
        const copy = { ...settings };
        for (const [field, , max] of memoryFields) {
            const value = profile[field];
            if (max ? Number.isInteger(value) && value >= 1 && value <= max : typeof value === 'boolean') copy[field] = value;
        }
        return copy;
    }
    return settings;
}
