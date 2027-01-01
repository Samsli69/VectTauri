/**
 * A renamed chat's ID before and after (SillyTavern's CHAT_RENAMED), for the locks that follow the rename: a collection's
 * chat locks and a lorebook selection's. A chat lock holds the chat's ID, its file name without `.jsonl`.
 */
const chatIdOfFile = fileName => String(fileName ?? '').replace(/\.jsonl$/u, '');

// The chat renames this page load followed (followChatRenameOfCollections), old chat ID → the name the server saved
// the file under. An operation under way across CHAT_RENAMED (a fork copying a parent's events, say) asks
// currentChatIdOf for the chat's ID now, so the lock it sets or clears names the new ID, not the one it started with.
const _followedChatRenames = new Map();

/**
 * Remembers a followed chat rename for operations under way across it.
 * @param {string} oldChatId - The chat's ID before the rename
 * @param {string} newChatId - The ID the server saved the renamed chat under
 */
export function rememberChatRename(oldChatId, newChatId) {
    if (!oldChatId || !newChatId || oldChatId === newChatId) return;
    _followedChatRenames.set(String(oldChatId), String(newChatId));
}

/**
 * The ID a chat has now, following the renames this page load followed: a chain old → new → newer resolves to its
 * latest name; a name no rename touched, or a chain that loops back, stays as it is.
 * @param {string} chatId
 * @returns {string}
 */
export function currentChatIdOf(chatId) {
    let current = String(chatId ?? '');
    const seen = new Set();
    while (_followedChatRenames.has(current) && !seen.has(current)) {
        seen.add(current);
        current = _followedChatRenames.get(current);
    }
    return current;
}

/**
 * The chat's ID before the rename, and the one its file was saved under. SillyTavern's event carries the new name as
 * typed, but its server drops what a file name cannot hold (a colon, a question mark, quotes) before saving, so the same
 * server cleaner is asked what it saved.
 * @param {{oldFileName?: string, newFileName?: string}} renamed - CHAT_RENAMED's data
 * @returns {Promise<{oldChatId: string, newChatId: string}>}
 * @throws {Error} When the server cannot say the name it saved
 */
export async function renamedChatIds({ oldFileName, newFileName } = {}) {
    // Loaded when a chat is renamed, so the collection and lorebook modules that import this load no host module.
    const { getSanitizedFilename } = await import('../sillytavern/identifiers.js');
    const savedFileName = await getSanitizedFilename(String(newFileName ?? ''));
    return { oldChatId: chatIdOfFile(oldFileName), newChatId: chatIdOfFile(savedFileName) };
}
