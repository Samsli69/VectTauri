/**
 * readEveryPage (src/shared/paged-listing.js): every item of a listing answered a page at a time.
 */
import { describe, expect, it, vi } from 'vitest';

import { readEveryPage } from '../src/shared/paged-listing.js';

const pointsNumbered = (from, count) => Array.from({ length: count }, (_, index) => ({ hash: from + index }));

/** A route that pages `points` by `pageSize`, answering hasMore and the total, or only the total. */
function pagedRoute(points, pageSize, { hasMore = true } = {}) {
    return vi.fn(async offset => ({
        items: points.slice(offset, offset + pageSize),
        total: points.length,
        ...(hasMore ? { hasMore: offset + pageSize < points.length } : {}),
    }));
}

describe('readEveryPage', () => {
    it('reads every page while the route says hasMore, each from the items already read', async () => {
        const points = pointsNumbered(0, 25);
        const readPage = pagedRoute(points, 10);
        expect(await readEveryPage(readPage)).toEqual(points);
        expect(readPage.mock.calls.map(([offset]) => offset)).toEqual([0, 10, 20]);
    });

    it('reads on by the total from a route that gives no hasMore', async () => {
        const points = pointsNumbered(0, 25);
        expect(await readEveryPage(pagedRoute(points, 10, { hasMore: false }))).toEqual(points);
    });

    it('reads one page from a route that gives neither, or an empty page', async () => {
        const readPage = vi.fn(async () => ({ items: pointsNumbered(0, 3) }));
        expect(await readEveryPage(readPage)).toHaveLength(3);
        expect(readPage).toHaveBeenCalledTimes(1);
        expect(await readEveryPage(async () => ({ items: [], hasMore: true }))).toEqual([]);
        expect(await readEveryPage(async () => null)).toEqual([]);
    });

    it('fails on a route that ignores the offset, rather than counting its first page again', async () => {
        const readPage = vi.fn(async () => ({ items: pointsNumbered(0, 10), total: 30 }));
        await expect(readEveryPage(readPage)).rejects.toThrow('ignores the offset');
        expect(readPage).toHaveBeenCalledTimes(2);
    });

    it('keeps a point whose hash is 0', async () => {
        const readPage = pagedRoute(pointsNumbered(0, 4), 2);
        expect((await readEveryPage(readPage)).map(point => point.hash)).toEqual([0, 1, 2, 3]);
    });
});
