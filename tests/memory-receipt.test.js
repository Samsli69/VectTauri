/**
 * @vitest-environment jsdom
 *
 * The memory receipt (src/features/recap/memory-receipt.js): "N memories used" under the latest reply, from the trace
 * the reply's retrieval finalized, the real trace store behind it. A click opens Last retrieval.
 */
/* global document -- this file runs under the jsdom environment */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({ handlers: new Map(), settings: {} }));

vi.mock('../src/sillytavern/events.js', () => ({
    event_types: {
        GENERATION_AFTER_COMMANDS: 'after_commands', CHARACTER_MESSAGE_RENDERED: 'rendered',
        MESSAGE_SWIPED: 'swiped', CHAT_CHANGED: 'chat_changed',
    },
    eventSource: { on: (name, handler) => host.handlers.set(name, handler) },
}));
vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: { get vecttauri() { return host.settings; } } }));
vi.mock('../src/sillytavern/chat.js', () => ({ getCurrentChatId: () => undefined }));
vi.mock('../src/shared/collection-ids.js', () => ({ getChatUUID: () => 'chat-a' }));
vi.mock('../src/shared/last-generation-core.js', () => ({ generationPastCommands: type => type }));
vi.mock('../src/features/lorebase/index.js', () => ({ isReplyGeneration: type => type !== 'quiet' }));
vi.mock('../src/features/vecttauri/index.js', () => ({ openRetrievalInspector: vi.fn(async () => {}) }));
// The barrel also exports the dialog, whose own tests are recap-dialog.test.js.
vi.mock('../src/features/recap/recap-dialog.js', () => ({ openRecap: vi.fn() }));

const { recordRetrievalTrace, finalizeRetrievalTrace, clearRetrievalTraces } = await import('../src/shared/retrieval-trace.js');
const { openRetrievalInspector } = await import('../src/features/vecttauri/index.js');
const { initializeMemoryReceipt } = await import('../src/features/recap/index.js');

const emit = (name, ...args) => host.handlers.get(name)(...args);
const start = (type = 'normal', isDryRun = false) => emit('after_commands', type, {}, isDryRun);
const receipts = () => [...document.querySelectorAll('.vfx-memory-receipt')];

function retrieve(injectedCount) {
    const token = recordRetrievalTrace('chat-a', { candidates: [] });
    finalizeRetrievalTrace('chat-a', token, { injectedCount, injectedEventIds: [] });
    return token;
}

function reply(count) {
    vi.advanceTimersByTime(10);
    start();
    if (count !== undefined) retrieve(count);
    emit('rendered', 2, 'normal');
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    clearRetrievalTraces();
    host.settings = {};
    document.body.innerHTML = '<div id="chat">'
        + '<div class="mes" mesid="0" is_user="false"><div class="mes_block">old reply</div></div>'
        + '<div class="mes" mesid="1" is_user="true"><div class="mes_block">me</div></div>'
        + '<div class="mes" mesid="2" is_user="false"><div class="mes_block">reply</div></div></div>';
    initializeMemoryReceipt();
    emit('chat_changed');
});

afterEach(() => vi.useRealTimers());

describe('the memory receipt', () => {
    it('shows the count under the latest reply', () => {
        reply(3);
        expect(receipts().map(r => r.textContent)).toEqual(['3 memories used']);
        expect(document.querySelector('[mesid="2"] .mes_block .vfx-memory-receipt')).not.toBeNull();
        expect(receipts()[0].type).toBe('button');
    });

    it('says 1 memory used', () => {
        reply(1);
        expect(receipts()[0].textContent).toBe('1 memory used');
    });

    it('speaks French when the interface does', () => {
        host.settings.ui_language = 'fr';
        reply(3);
        expect(receipts()[0].textContent).toBe('3 souvenirs utilisés');
    });

    it('shows on a swipe that reuses the search', () => {
        start();
        const token = retrieve(2);
        emit('rendered', 2, 'normal');
        emit('swiped');
        vi.advanceTimersByTime(1000);
        start('swipe');
        finalizeRetrievalTrace('chat-a', token, { injectedCount: 2, injectedEventIds: [] });
        emit('rendered', 2, 'normal');
        expect(receipts()[0].textContent).toBe('2 memories used');
    });

    it('shows none when nothing was injected', () => {
        reply(0);
        expect(receipts()).toEqual([]);
    });

    it('shows none for a reply that retrieved nothing, never the previous count', () => {
        reply(3);
        reply();
        expect(receipts()).toEqual([]);
    });

    it('shows none after a quiet or dry generation', () => {
        retrieve(3);
        vi.advanceTimersByTime(10);
        start('quiet');
        start('normal', true);
        emit('rendered', 2, 'normal');
        expect(receipts()).toEqual([]);
    });

    it('keeps the reply under way through a quiet generation beside it', () => {
        start();
        retrieve(3);
        start('quiet');
        emit('rendered', 2, 'normal');
        expect(receipts()).toHaveLength(1);
    });

    it('keeps one receipt, and drops it on a swipe or a chat change', () => {
        reply(3);
        reply(4);
        expect(receipts().map(r => r.textContent)).toEqual(['4 memories used']);
        emit('swiped');
        expect(receipts()).toEqual([]);
        reply(4);
        emit('chat_changed');
        expect(receipts()).toEqual([]);
    });

    it('shows none for a chat just opened', () => {
        retrieve(3);
        emit('rendered', 2, 'normal');
        expect(receipts()).toEqual([]);
    });

    it('opens Last retrieval on click', () => {
        reply(3);
        receipts()[0].click();
        expect(openRetrievalInspector).toHaveBeenCalledTimes(1);
    });

    it('gives no count to a /sendas message after a failed reply', () => {
        start();
        retrieve(3);
        emit('rendered', 2, 'command');
        expect(receipts()).toEqual([]);
    });

    it('keeps the reply under way past a command message, and lands on the message rendered', () => {
        start();
        retrieve(3);
        document.getElementById('chat').insertAdjacentHTML('beforeend',
            '<div class="mes" mesid="3" is_user="false"><div class="mes_block">sent as</div></div>');
        emit('rendered', 3, 'command');
        emit('rendered', 2, 'normal');
        expect(document.querySelector('[mesid="2"] .vfx-memory-receipt')).not.toBeNull();
        expect(receipts()).toHaveLength(1);
    });

    it('opens the retrieval it counted, not a later search', () => {
        reply(3);
        retrieve(9);
        receipts()[0].click();
        expect(openRetrievalInspector).toHaveBeenCalledWith(expect.objectContaining({ injectedCount: 3 }));
    });

    it('counts its own reply, not a test search run while it was written', () => {
        start();
        const token = retrieve(3);
        const tested = recordRetrievalTrace('chat-a', { candidates: [] }, { isPreview: true });
        finalizeRetrievalTrace('chat-a', tested, { injectedCount: 9, injectedEventIds: [] });
        emit('rendered', 2, 'normal');
        expect(receipts()[0].textContent).toBe('3 memories used');

        emit('swiped');
        vi.advanceTimersByTime(1000);
        start('swipe');
        finalizeRetrievalTrace('chat-a', token, { injectedCount: 3, injectedEventIds: [] });
        emit('rendered', 2, 'swipe');
        expect(receipts()[0].textContent).toBe('3 memories used');
    });
});
