/**
 * @vitest-environment jsdom
 *
 * "Last retrieval" (src/features/vecttauri/retrieval-inspector.js): the final injected
 * result it shows after a trace is finalized (real injected events, final block bytes,
 * shared-budget finalize, budget drops) and its provisional wording before finalization,
 * plus the new trimmed/replaced status labels.
 */
/* global document -- this file runs under the jsdom environment */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({ popup: null }));

vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: { vecttauri: {} } }));
vi.mock('../src/sillytavern/chat.js', () => ({ getCurrentChatId: () => 'chat-id' }));
vi.mock('../src/shared/collection-ids.js', () => ({ getChatUUID: () => 'chat-uuid' }));
vi.mock('../src/sillytavern/vecttauri-popup.js', () => ({
    openVectTauriPopup: vi.fn(async body => { host.popup = body; }),
}));

import {
    buildRetrievalTrace, clearRetrievalTraces, finalizeRetrievalTrace, recordRetrievalTrace,
} from '../src/shared/retrieval-trace.js';
import { openRetrievalInspector, renderTraceRows, traceResultLine } from '../src/features/vecttauri/retrieval-inspector.js';

const ev = (i, extra = {}) => ({
    event_id: `e${i}`, summary: `summary e${i}`, importance: 5, _finalScore: 1 - i * 0.01, ...extra,
});

function makeTrace() {
    const one = ev(1), two = ev(2), three = ev(3);
    return buildRetrievalTrace({
        queryText: 'where is the key', backend: 'qdrant', rejected: [],
        scored: [one, two, three], deduped: [one, two, three], contextDeduped: [one, two, three],
        final: [one, two],
    });
}

beforeEach(() => {
    clearRetrievalTraces();
    host.popup = null;
    document.body.innerHTML = '';
});

describe('traceResultLine', () => {
    it('says a provisional trace is before formatting/budget', () => {
        expect(traceResultLine(makeTrace())).toBe('2 injected of 3 candidate(s) · before formatting/budget');
        expect(traceResultLine(null)).toBe('');
    });

    it('shows the final count, bytes, shared-budget state and budget drops', () => {
        const trace = makeTrace();
        trace.candidates = trace.candidates.slice(0, 2);
        const token = recordRetrievalTrace('chat-uuid', trace);
        finalizeRetrievalTrace('chat-uuid', token, {
            injectedEventIds: ['e1'], injectedCount: 1, injectedBytes: 1234, sharedBudgetFinalized: true,
            droppedEventKeys: ['e2'], droppedCount: 1,
        });
        expect(traceResultLine(trace)).toBe('1 injected of 3 candidate(s) · 1,234 B final block · shared budget finalized · 1 dropped by budget');
        const plain = makeTrace();
        const plainToken = recordRetrievalTrace('chat-plain', plain);
        finalizeRetrievalTrace('chat-plain', plainToken, {
            injectedEventIds: ['e1', 'e2'], injectedCount: 2, injectedBytes: 900, sharedBudgetFinalized: false,
        });
        expect(traceResultLine(plain)).toBe('2 injected of 3 candidate(s) · 900 B final block · shared budget not used');
    });
});

describe('renderTraceRows statuses', () => {
    it('labels a budget-trimmed event and a StoryArc-replaced event with their notes', () => {
        const html = renderTraceRows({
            candidates: [
                { key: 'a', summary: 'trimmed', status: 'trimmed_by_budget', rank: 2, note: 'kept by the search, then dropped when formatting or the budget trimmed the block' },
                { key: 'b', summary: 'replaced', status: 'replaced_by_story_arc', rank: 3, note: 'the StoryArc block replaced the pre-search events for this reply' },
                { key: 'c', summary: 'kept', status: 'injected', rank: 1 },
            ],
        });
        expect(html).toContain('Trimmed by formatting or budget');
        expect(html).toContain('Replaced by StoryArc');
        expect(html).toContain('budget trimmed the block');
        expect(html).toContain('StoryArc block replaced');
    });
});

describe('openRetrievalInspector', () => {
    it('shows no trace yet when the chat has none', async () => {
        await openRetrievalInspector();
        expect(host.popup.innerHTML).toContain('No retrieval yet for this chat.');
    });

    it('shows the provisional search result before finalization', async () => {
        recordRetrievalTrace('chat-uuid', makeTrace());
        await openRetrievalInspector();
        expect(host.popup.innerHTML).toContain('2 injected of 3 candidate(s)');
        expect(host.popup.innerHTML).toContain('before formatting/budget');
        expect(host.popup.innerHTML).toContain('summary e1');
    });

    it('shows the final injected result, budget state, dropped keys and the new status', async () => {
        const trace = makeTrace();
        const token = recordRetrievalTrace('chat-uuid', trace);
        finalizeRetrievalTrace('chat-uuid', token, {
            injectedEventIds: ['e1'], injectedCount: 1, injectedBytes: 1500, sharedBudgetFinalized: true,
            droppedEventKeys: ['e2'], droppedCount: 1,
        });
        await openRetrievalInspector();
        const html = host.popup.innerHTML;
        expect(html).toContain('1 injected of 3 candidate(s)');
        expect(html).toContain('1,500 B final block');
        expect(html).toContain('shared budget finalized');
        expect(html).toContain('1 dropped by budget');
        expect(html).toContain('Dropped by budget: e2');
        expect(html).toContain('Trimmed by formatting or budget');
        expect(html).toContain('summary e1');
        expect(html).not.toContain('before formatting/budget');
    });
});

describe('openRetrievalInspector with a trace given', () => {
    it('shows that one, not the latest', async () => {
        const counted = makeTrace();
        recordRetrievalTrace('chat-uuid', counted);
        recordRetrievalTrace('chat-uuid', buildRetrievalTrace({
            queryText: 'a later test search', backend: 'qdrant', rejected: [],
            scored: [], deduped: [], contextDeduped: [], final: [],
        }));
        await openRetrievalInspector(counted);
        expect(host.popup.innerHTML).toContain('where is the key');
        expect(host.popup.innerHTML).not.toContain('a later test search');
    });
});
