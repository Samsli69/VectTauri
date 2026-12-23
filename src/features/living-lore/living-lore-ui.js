/**
 * What the WorldInfo page's Living lorebook card draws from a reading of the open chat: the entries of its lorebooks,
 * those with an update to review first, a page at a time. An update shows each change as the passage taken out, the one
 * put in, why, and the events behind it. A button carries data-living-action, and its entry's book and uid.
 * Pure: builds strings.
 */
import { button, emptyState, iconButton, listRow, pager, recordCard, resultList, statusPill } from '../../shared/gui-dna/gui-dna-core.js';
import { LIVING_STATE, SKIP_REASON } from './living-lore-core.js';

const ROWS_PER_PAGE = 20;
export const LIVING_ACTION = Object.freeze({
    accept: 'accept', reject: 'reject', undo: 'undo', show: 'show', lock: 'lock', unlock: 'unlock', previousPage: 'page-previous', nextPage: 'page-next',
});

const SKIP_TEXT = {
    [SKIP_REASON.persona]: 'About your persona', [SKIP_REASON.code]: 'Holds template code', [SKIP_REASON.empty]: 'No text',
};

const dataOf = (action, row) => ({ 'living-action': action, book: row.bookName, uid: row.uid });

function lockButton(row) {
    const isLocked = row.state === LIVING_STATE.locked;
    return iconButton({
        icon: isLocked ? 'fa-lock' : 'fa-lock-open', title: isLocked ? 'Unlock: follow the story again' : 'Lock: keep this entry as it is in this chat',
        isPressed: isLocked, status: isLocked ? '' : 'success', data: dataOf(isLocked ? LIVING_ACTION.unlock : LIVING_ACTION.lock, row),
    });
}

/** A text's lines, the first after its label, each its own line of the list. */
const linesOf = (label, text, icon, status) => String(text).split('\n').filter(line => line.trim())
    .map((line, index) => ({ icon, status, ...(index ? { name: line } : { text: label, name: line }) }));

function changeMarkup(change) {
    return resultList({
        lines: [
            ...linesOf('Before', change.before, 'fa-minus', 'danger'),
            ...(change.after ? linesOf('After', change.after, 'fa-plus', 'success') : [{ text: 'Removed', icon: 'fa-minus', status: 'danger' }]),
            ...linesOf('Why', change.why, 'fa-circle-question'),
            ...change.events.flatMap(event => linesOf('Event', event, 'fa-timeline')),
        ],
    });
}

/** Show and Undo, for an entry this chat updated. */
function versionButtons(row, isOpen) {
    if (!row.isUpdated) return [];
    const show = button({ text: isOpen ? 'Hide' : 'Show', icon: 'fa-eye', kind: 'quiet', data: dataOf(LIVING_ACTION.show, row) });
    return row.canUndo ? [show, button({ text: 'Undo', icon: 'fa-rotate-left', data: dataOf(LIVING_ACTION.undo, row) })] : [show];
}

const updatedPills = row => (row.isUpdated ? [statusPill({ text: 'Updated in this chat', status: 'accent' })] : []);

/** What the version this chat sends changed, and the whole entry as it sends it. */
const versionMarkup = row => row.version.changes.map(changeMarkup).join('')
    + resultList({ heading: { text: 'The entry in this chat' }, lines: row.text.split('\n').filter(line => line.trim()).map(name => ({ name })) });

function reviewMarkup(row, isOpen) {
    return recordCard({
        icon: 'fa-pen-to-square', name: row.title,
        pills: [statusPill({ text: 'To review', status: 'warning' }), ...updatedPills(row), statusPill({ name: row.bookName, icon: 'fa-book' })],
        actions: [
            button({ text: 'Accept', icon: 'fa-check', kind: 'primary', data: dataOf(LIVING_ACTION.accept, row) }),
            button({ text: 'Reject', icon: 'fa-xmark', data: dataOf(LIVING_ACTION.reject, row) }),
            ...versionButtons(row, isOpen),
            lockButton(row),
        ],
        body: row.proposal.changes.map(changeMarkup).join('') + (isOpen && row.version ? versionMarkup(row) : ''),
    });
}

function statePill(row) {
    if (row.state === LIVING_STATE.skipped) return statusPill({ text: SKIP_TEXT[row.skipReason] });
    if (row.state === LIVING_STATE.locked) return statusPill({ text: 'Locked', icon: 'fa-lock' });
    if (!row.newEventCount) return statusPill({ text: 'Up to date', status: 'success' });
    return statusPill({ name: `${row.newEventCount} new ${row.newEventCount === 1 ? 'event' : 'events'}`, status: row.state === LIVING_STATE.due ? 'warning' : 'neutral' });
}

function rowMarkup(row, isOpen) {
    const actions = [...versionButtons(row, isOpen), ...(row.state === LIVING_STATE.skipped ? [] : [lockButton(row)])];
    const markup = listRow({
        icon: 'fa-book', name: row.title, sub: { name: row.bookName },
        pills: [...updatedPills(row), statePill(row)], actions,
    });
    return isOpen && row.version ? markup + versionMarkup(row) : markup;
}

const ORDER = [LIVING_STATE.toReview, LIVING_STATE.due, LIVING_STATE.followed, LIVING_STATE.locked, LIVING_STATE.skipped];
/** What waits for an answer, then what this chat updated, then the rest, the most new events first. */
const rankOf = row => (row.state === LIVING_STATE.toReview ? 0 : row.isUpdated ? 1 : 2 + ORDER.indexOf(row.state));

/**
 * One page of the chat's entries.
 * @param {object} shown
 * @param {import('./living-lore-core.js').LivingRow[]} shown.rows
 * @param {string} shown.word - Searched in the titles
 * @param {number} shown.pageIndex - From 0, held to the pages there are
 * @param {string|null} shown.openKey - The updated entry shown whole
 * @returns {{list: string, pagerMarkup: string, pageIndex: number}}
 */
export function livingLoreListMarkup({ rows, word, pageIndex, openKey }) {
    const wanted = word.trim().toLowerCase();
    const found = rows
        .filter(row => row.skipReason !== SKIP_REASON.empty && row.title.toLowerCase().includes(wanted))
        .sort((a, b) => rankOf(a) - rankOf(b) || b.newEventCount - a.newEventCount);
    if (!found.length) {
        return { list: emptyState({ icon: 'fa-book', text: wanted ? 'No entry matches.' : "This chat's lorebooks have no entry to follow." }), pagerMarkup: '', pageIndex: 0 };
    }
    const pageCount = Math.ceil(found.length / ROWS_PER_PAGE);
    const page = Math.min(Math.max(0, pageIndex), pageCount - 1);
    const list = found.slice(page * ROWS_PER_PAGE, (page + 1) * ROWS_PER_PAGE)
        .map(row => (row.proposal && row.state === LIVING_STATE.toReview ? reviewMarkup : rowMarkup)(row, row.key === openKey)).join('');
    const pagerMarkup = pageCount > 1
        ? pager({ page, pageCount, previousData: { 'living-action': LIVING_ACTION.previousPage }, nextData: { 'living-action': LIVING_ACTION.nextPage } }) : '';
    return { list, pagerMarkup, pageIndex: page };
}
