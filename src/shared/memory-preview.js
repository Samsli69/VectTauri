import { noticePopup } from '../sillytavern/popup.js';

export async function previewMemory(ticket, loreText) {
    const body = document.createElement('div');
    const labels = { eventBase: 'EventBase', recap: 'Recap', pins: 'Core facts', state: 'Story state', lore: 'LoreBase', quotes: 'Exact quotes' };
    for (const [key, text] of Object.entries({ ...ticket.texts, lore: loreText })) {
        if (!text) continue;
        const heading = document.createElement('strong');
        heading.textContent = labels[key];
        const block = document.createElement('div');
        block.style.whiteSpace = 'pre-wrap';
        block.style.overflowWrap = 'anywhere';
        block.textContent = text;
        body.append(heading, block);
    }
    if (!body.childElementCount) return;
    await noticePopup([
        { text: 'Memory prepared for this reply' },
        { text: 'Close to continue generation. World Info is assembled separately by the host.' },
    ], { body, isWide: true });
}
