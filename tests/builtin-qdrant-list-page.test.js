/**
 * The built-in Qdrant `/chunks/list` route reads a page, not the collection: a caller asking for N points
 * costs the scroll requests that page needs, while a caller asking for everything still walks every point
 * in the same point-id order as before.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../../../script.js', () => ({
    getRequestHeaders: vi.fn(() => ({ 'Content-Type': 'application/json' })),
}));
vi.mock('../../../../extensions.js', () => ({
    extension_settings: { vecttauri: {} },
}));
vi.mock('../../../../secrets.js', () => ({
    findSecret: vi.fn(async () => null),
    secret_state: {},
}));
vi.mock('../src/sillytavern/user.js', () => ({
    getCurrentUserHandle: () => null,
}));
vi.mock('../../../../utils.js', () => ({
    getStringHash: (str) => String(str).split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 1000003, 7),
}));

import { builtinFetch } from '../src/features/vector-backend/builtin-similharity.js';
import { resetBuiltinStoreProbe } from '../src/features/vector-backend/builtin-store.js';

const H = '/api/plugins/similharity';
const COLLECTION = 'big';

function post(path, body) {
    return builtinFetch(path, { method: 'POST', body: JSON.stringify(body ?? {}) });
}

function json(body, status = 200) {
    const text = JSON.stringify(body);
    return {
        ok: status >= 200 && status < 300,
        status,
        statusText: status === 200 ? 'OK' : 'Error',
        text: async () => text,
        json: async () => body,
    };
}

/** A minimal Qdrant that stores EventBase points and answers scroll/count in point-id order. */
function fakeQdrant(count) {
    const calls = [];
    const points = Array.from({ length: count }, (_, id) => ({
        id,
        payload: {
            hash: id,
            text: `event ${id}`,
            eventbase: true,
            source_window_end: id,
            type: 'chat',
        },
    }));
    const matchesClause = (clause, point) => {
        if (clause.must) return clause.must.every(part => matchesClause(part, point));
        if (clause.should) return clause.should.some(part => matchesClause(part, point));
        if (clause.match) return point.payload[clause.key] === clause.match.value;
        if (clause.range) {
            const actual = Number(point.payload[clause.key]);
            const { gt, gte, lt, lte } = clause.range;
            if (gt !== undefined && !(actual > gt)) return false;
            if (gte !== undefined && !(actual >= gte)) return false;
            if (lt !== undefined && !(actual < lt)) return false;
            if (lte !== undefined && !(actual <= lte)) return false;
            return true;
        }
        return true;
    };
    const matches = (filter, point) => {
        if (!filter) return true;
        if (filter.must && !filter.must.every(clause => matchesClause(clause, point))) return false;
        if (filter.must_not && filter.must_not.some(clause => matchesClause(clause, point))) return false;
        if (filter.should?.length && !filter.should.some(clause => matchesClause(clause, point))) return false;
        return true;
    };
    globalThis.fetch = vi.fn(async (url, init = {}) => {
        const parsed = new URL(String(url));
        const call = {
            path: parsed.pathname,
            method: String(init.method || 'GET').toUpperCase(),
            body: init.body ? JSON.parse(init.body) : null,
        };
        calls.push(call);
        if (call.path === '/') return json({ version: '1.15.0' });
        if (call.path === '/collections' && call.method === 'GET') {
            return json({ result: { collections: [] } });
        }
        if (call.path === `/collections/${COLLECTION}/points/count`) {
            return json({ result: { count: points.filter(point => matches(call.body?.filter, point)).length } });
        }
        if (call.path === `/collections/${COLLECTION}/points/scroll`) {
            const filtered = points.filter(point => matches(call.body?.filter, point));
            const start = call.body?.offset === undefined
                ? 0
                : Math.max(0, filtered.findIndex(point => String(point.id) === String(call.body.offset)) + 1);
            const page = filtered.slice(start, start + (call.body?.limit || 10));
            const next = start + page.length < filtered.length ? page.at(-1)?.id : null;
            return json({ result: { points: page, next_page_offset: next ?? null } });
        }
        return json({ result: {} });
    });
    return calls;
}

const list = body => post(`${H}/chunks/list`, { backend: 'qdrant', collectionId: COLLECTION, ...body });
const scrollCalls = calls => calls.filter(call => call.path === `/collections/${COLLECTION}/points/scroll`);

beforeEach(() => {
    vi.clearAllMocks();
    resetBuiltinStoreProbe();
});

afterEach(() => {
    delete globalThis.fetch;
    delete globalThis.SillyTavern;
});

async function initializeLocal() {
    const response = await post(`${H}/backend/init/qdrant`, {
        host: '127.0.0.1', port: 6333, url: null, apiKey: null,
    });
    expect(response.ok).toBe(true);
}

describe('builtin Qdrant /chunks/list paging', () => {
    it('a page of ten points costs one scroll, not the whole collection', async () => {
        const calls = fakeQdrant(10000);
        await initializeLocal();

        const response = await list({ limit: 10 });
        const data = await response.json();

        expect(data.items).toHaveLength(10);
        expect(data.items.map(item => item.hash)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
        expect(data.total).toBe(10000);
        expect(data.hasMore).toBe(true);
        expect(scrollCalls(calls)).toHaveLength(1);
        expect(scrollCalls(calls)[0].body.limit).toBe(10);
    });

    it('a whole-collection caller still gets every point, in point-id order', async () => {
        const calls = fakeQdrant(10000);
        await initializeLocal();

        const response = await list({});
        const data = await response.json();

        expect(data.items).toHaveLength(10000);
        expect(data.items.map(item => item.hash)).toEqual(Array.from({ length: 10000 }, (_, i) => i));
        expect(data.total).toBe(10000);
        expect(data.hasMore).toBe(false);
        // The default scroll page is 100, so the whole collection costs the same 100 pages as before.
        expect(scrollCalls(calls)).toHaveLength(100);
        expect(calls.filter(call => call.path === `/collections/${COLLECTION}/points/count`)).toHaveLength(0);
    });

    it('an offset page reads only up to the end of that page', async () => {
        const calls = fakeQdrant(10000);
        await initializeLocal();

        const response = await list({ offset: 5000, limit: 10 });
        const data = await response.json();

        expect(data.items.map(item => item.hash)).toEqual([5000, 5001, 5002, 5003, 5004, 5005, 5006, 5007, 5008, 5009]);
        expect(data.total).toBe(10000);
        expect(data.hasMore).toBe(true);
        // 50 pages to pass by 5 000 points, then one page for the ten wanted.
        expect(scrollCalls(calls)).toHaveLength(51);
        expect(scrollCalls(calls).at(-1).body.limit).toBe(10);
    });

    it('a window filter bounds the scroll to the recent points', async () => {
        const calls = fakeQdrant(10000);
        await initializeLocal();

        const response = await list({
            filter: { must: [{ key: 'source_window_end', range: { gte: 9900 } }] },
            scrollLimit: 500,
        });
        const data = await response.json();

        expect(data.items).toHaveLength(100);
        expect(data.items[0].hash).toBe(9900);
        expect(data.items.at(-1).hash).toBe(9999);
        expect(data.total).toBe(100);
        expect(data.hasMore).toBe(false);
        expect(scrollCalls(calls)).toHaveLength(1);
        expect(scrollCalls(calls)[0].body.filter.must).toContainEqual({
            key: 'source_window_end', range: { gte: 9900 },
        });
    });

    it('a page past the end is empty and reports the collection count', async () => {
        const calls = fakeQdrant(42);
        await initializeLocal();

        const response = await list({ offset: 100, limit: 10 });
        const data = await response.json();

        expect(data.items).toEqual([]);
        expect(data.total).toBe(42);
        expect(data.hasMore).toBe(false);
        expect(scrollCalls(calls)).toHaveLength(1);
    });
});
