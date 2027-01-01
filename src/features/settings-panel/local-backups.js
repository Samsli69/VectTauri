// One complete portable export per collection, updated at most once per hour.
// Browser storage is local to this WebView. Downloading a copy is independent of it.
const DB_NAME = 'vecttauri-backups';
const STORE = 'snapshots';

async function transaction(mode, action) {
    const db = await new Promise((resolve, reject) => {
        const open = indexedDB.open(DB_NAME, 1);
        open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: 'key' }).createIndex('account', 'account');
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
    });
    try {
        return await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, mode);
            const request = action(tx.objectStore(STORE));
            tx.oncomplete = () => resolve(request.result);
            tx.onabort = () => reject(tx.error);
        });
    } finally {
        db.close();
    }
}

export function listBackups(account) {
    return transaction('readonly', store => store.index('account').getAll(account));
}

export function deleteBackup(key) {
    return transaction('readwrite', store => store.delete(key));
}

/**
 * Delete the whole local-backup database: every copy kept on this device. Resolves when none exists yet, and rejects
 * while another tab still holds the database open.
 * @returns {Promise<void>}
 */
export function deleteAllBackups() {
    return new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') {
            reject(new Error('IndexedDB is unavailable.'));
            return;
        }
        const request = indexedDB.deleteDatabase(DB_NAME);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error || new Error('Local backups could not be deleted.'));
        request.onblocked = () => reject(new Error('Local backups are open in another tab. Close it and try again.'));
    });
}

export async function saveBackup({ key, account, exportData, automatic, current }) {
    const last = await transaction('readonly', store => store.get(key));
    if (automatic && last && Date.now() - last.at < 3600000) return false;
    if (!current()) return false;
    const data = await exportData();
    if (data.truncated || data.stats?.truncated || !data.chunks?.length || data.chunks.some(chunk => !chunk.text?.trim())) {
        throw new Error('Empty or incomplete export. Previous backup preserved.');
    }
    const bytes = new TextEncoder().encode(JSON.stringify(data));
    if (!current()) return false;
    await transaction('readwrite', store => store.put({ key, account, at: Date.now(), bytes, name: data.collection.name, count: data.chunks.length }));
    return true;
}
