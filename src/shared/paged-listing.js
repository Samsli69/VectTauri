/**
 * Every item of a listing that answers a page at a time, as Similharity's /chunks/list does. Pure.
 */

/** What tells one listed item from another: its point hash, else its ID. */
const itemKeyOf = item => item?.hash ?? item?.id;

/**
 * Every item a listing holds, read a page at a time from offset 0 until the listing says none is left: while it
 * answers hasMore, or, from a route that gives no hasMore, while fewer items than its total have been read. A page
 * that opens with an item already read means the route ignored the offset: the read fails rather than counting the
 * same items twice.
 *
 * @param {(offset: number) => Promise<{items?: object[], total?: number, hasMore?: boolean}>} readPage - Reads the
 *   page starting at `offset`, the number of items already read
 * @returns {Promise<object[]>}
 * @throws {Error} When a page repeats items already read, or as readPage throws
 */
export async function readEveryPage(readPage) {
    const items = [];
    const keysRead = new Set();
    for (;;) {
        const page = await readPage(items.length);
        const pageItems = Array.isArray(page?.items) ? page.items : [];
        if (pageItems.length === 0) return items;
        const firstKey = itemKeyOf(pageItems[0]);
        if (firstKey !== undefined && keysRead.has(firstKey)) {
            throw new Error(`the listing gave items already read for the page at ${items.length}, so it ignores the offset`);
        }
        // One push per item, not push(...pageItems): a page of 50 000 nears the engines' argument limit.
        for (const item of pageItems) {
            const key = itemKeyOf(item);
            if (key !== undefined) keysRead.add(key);
            items.push(item);
        }
        const isMoreLeft = page.hasMore === true || (Number.isSafeInteger(page.total) && items.length < page.total);
        if (!isMoreLeft) return items;
    }
}
