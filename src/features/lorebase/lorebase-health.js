import { loadWorldInfo } from '../../sillytavern/world-info.js';
import { chatBookNames, selectionInUseHere } from './lorebase-chat-books.js';
import { BADGES, isDecidedRow, isSuggested, selectionRows } from './lorebase-selection-core.js';
import { selectedUidsOf } from './lorebase-selections-core.js';

const line = (text, name) => ({ text, name: String(name) });

/** Read the selection for this chat without opening the chooser or recording any entries as seen. */
export async function loreHealth() {
    let books;
    try {
        books = [...new Set(chatBookNames())];
    } catch {
        return [line('Lorebooks', 'Could not list this chat’s books.')];
    }
    if (!books.length) return [line('Lorebooks', 'No books linked to this chat.')];

    // Snapshot the locks before any asynchronous read. A chat change can select a different set of entries.
    const selections = books.map(bookName => {
        try {
            return selectedUidsOf(selectionInUseHere(bookName));
        } catch {
            return null;
        }
    });
    let read = 0;
    let entries = 0;
    let selected = 0;
    let inactive = 0;
    let missing = 0;
    let disabled = 0;
    let suggested = 0;
    let review = 0;
    let long = 0;
    let duplicates = 0;
    const seen = new Set();
    for (const [index, bookName] of books.entries()) {
        const selectedUids = selections[index];
        if (!selectedUids) continue;
        try {
            const book = await loadWorldInfo(bookName);
            if (!book?.entries || typeof book.entries !== 'object') continue;
            const rows = selectionRows(book, { selectedUids });
            const items = Object.values(book.entries);
            const listed = new Set(rows.map(row => row.uid));
            missing += selectedUids.filter(uid => !listed.has(uid)).length;
            read++;
            entries += rows.length;
            for (const [i, row] of rows.entries()) {
                if (row.isSelected) {
                    selected++;
                    if (!isDecidedRow(row)) inactive++;
                    else if (row.recommendation !== 'Suggested for LoreBase') review++;
                }
                if (row.isDisabled) disabled++;
                if (isSuggested(row)) suggested++;
                if (row.badges.includes(BADGES.long)) long++;
                // Case and internal whitespace can change scripts and macros. Compare complete bodies only.
                const body = String(items[i].content ?? '').trim();
                if (!body) continue;
                if (seen.has(body)) duplicates++;
                else seen.add(body);
            }
        } catch {
            // One unavailable book must not hide the rest, or expose a host error that can contain its text.
        }
    }

    return [
        line('Lorebooks read', `${read} / ${books.length}`),
        ...(read < books.length ? [line('Unread books excluded', books.length - read)] : []),
        line('Entries', entries),
        line('Selected here', selected),
        line('Selected but disabled or ineligible', inactive),
        line('Missing selected entries', missing),
        line('Selected entries to review', review),
        line('Suggested additions', suggested),
        line('Disabled entries', disabled),
        line('Long entries (≈ 1,000+ tokens)', long),
        line('Duplicate bodies beyond the first copy', duplicates),
    ];
}
