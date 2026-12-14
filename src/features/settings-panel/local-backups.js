// One complete portable export per collection, updated at most once per hour.
// Browser storage is local to this WebView. Downloading a copy is independent of it.
const STORE = 'snapshots';

async function transaction(mode, action) {
    const db = await new Promise((resolve, reject) => {
        const open = indexedDB.open('vecttauri-backups', 1);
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
