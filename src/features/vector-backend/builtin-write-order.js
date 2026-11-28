/**
 * Per-collection write serialization and hedge-overtake tracking for the
 * built-in Similharity shim (ported from Similharity-Plugin-Dev/collection-write-order.js).
 *
 * Inserts register their points on arrival before any async work (embedding,
 * change-number prep). Deletes, edits, and purges mark matching in-flight
 * inserts as overtaken so a slow/hedged attempt cannot resurrect removed items.
 * Writes for the same collection serialize via queueWrite so concurrent writes
 * and change reads never observe partial state or race on change counters.
 */

export const TENANT_FIELDS = Object.freeze(['content_type', 'type', 'sourceId']);

function hashKeyOf(hash) {
    const text = String(hash ?? '').trim();
    const number = Number(text);
    return text !== '' && Number.isFinite(number) ? String(number) : text;
}

function namedTenantFields(tenant = {}) {
    return TENANT_FIELDS.filter(field => tenant?.[field]).map(field => [field, String(tenant[field])]);
}

/**
 * Creates a per-collection write order coordinator.
 * @returns {{startInsert: Function, overtake: Function, overtakeWhere: Function, queueWrite: Function}}
 */
export function createCollectionWriteOrder() {
    const insertsByCollection = new Map();
    const lastWriteByCollection = new Map();

    function startInsert(collectionKey, points) {
        const insert = {
            points: points.map(point => ({
                hashKey: hashKeyOf(point.hash),
                tenant: Object.fromEntries(
                    TENANT_FIELDS.map(field => [
                        field,
                        point.tenant?.[field] === undefined ? undefined : String(point.tenant[field]),
                    ]),
                ),
                isOvertaken: false,
            })),
        };
        if (!insertsByCollection.has(collectionKey)) insertsByCollection.set(collectionKey, new Set());
        insertsByCollection.get(collectionKey).add(insert);
        return {
            isOvertaken: position => insert.points[position]?.isOvertaken === true,
            finish: () => {
                const inserts = insertsByCollection.get(collectionKey);
                inserts?.delete(insert);
                if (inserts?.size === 0) insertsByCollection.delete(collectionKey);
            },
        };
    }

    function overtake(collectionKey, { hashes = null, tenant = {} } = {}) {
        const hashKeys = hashes === null ? null : new Set(hashes.map(hashKeyOf));
        const tenantFields = namedTenantFields(tenant);
        let overtakenCount = 0;
        for (const insert of insertsByCollection.get(collectionKey) ?? []) {
            for (const point of insert.points) {
                if (point.isOvertaken || (hashKeys && !hashKeys.has(point.hashKey))) continue;
                if (!tenantFields.every(([field, value]) => point.tenant[field] === value)) continue;
                point.isOvertaken = true;
                overtakenCount += 1;
            }
        }
        return overtakenCount;
    }

    function overtakeWhere(isPurged) {
        let overtakenCount = 0;
        for (const collectionKey of insertsByCollection.keys()) {
            if (isPurged(collectionKey)) overtakenCount += overtake(collectionKey);
        }
        return overtakenCount;
    }

    function queueWrite(collectionKey, write) {
        const previous = lastWriteByCollection.get(collectionKey) ?? Promise.resolve();
        const result = previous.catch(() => undefined).then(write);
        const settled = result.then(() => undefined, () => undefined);
        lastWriteByCollection.set(collectionKey, settled);
        return result.finally(() => {
            if (lastWriteByCollection.get(collectionKey) === settled) {
                lastWriteByCollection.delete(collectionKey);
            }
        });
    }

    return { startInsert, overtake, overtakeWhere, queueWrite };
}

/**
 * Filters out items overtaken by a later delete, edit, or purge while waiting.
 * @template T
 * @param {T[]} items
 * @param {{isOvertaken: (position: number) => boolean}} registered
 * @returns {T[]}
 */
export function itemsStillToWrite(items, registered) {
    return items.filter((_, position) => !registered.isOvertaken(position));
}
