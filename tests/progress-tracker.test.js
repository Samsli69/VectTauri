/**
 * @vitest-environment jsdom
 *
 * The progress panel (src/shared/progress-tracker.js) on GUI-DNA: a compact card in the corner, or on a touch screen
 * over a backdrop covering the page; its pills name their units, so an EventBase run counts messages and events where
 * the old panel said "Chunks 12/13 (1 left)"; Stop and close; the verdict stays on the panel; and where show() places
 * it over SillyTavern's popups.
 *
 * The touch layout serves the auto-sync switch's catch-up (catchUpBeforeAutoSync), which the Playwright e2e cannot
 * reach: it runs a desktop viewport, so `matchMedia('(hover: none) and (pointer: coarse)')` is always false there.
 */
/* global window, document -- this file runs under the jsdom environment */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// progress-tracker.js imports src/sillytavern/log.js, whose host import does not resolve under vitest.
vi.mock('../src/sillytavern/log.js', () => ({
    log: { verbose: () => {}, trace: () => {}, error: () => {}, warn: () => {}, lifecycle: () => {}, log: () => {}, enabled: () => false },
}));

// SillyTavern's popup.js, as src/sillytavern/popup.js imports it. getTopmostModalLayer is SillyTavern 1.19.0's:
// the last open dialog that is not closing, else the page.
vi.mock('../../../../popup.js', () => ({
    POPUP_RESULT: {},
    POPUP_TYPE: {},
    Popup: class {},
    getTopmostModalLayer: () => Array.from(document.querySelectorAll('dialog[open]:not([closing])')).pop() ?? document.body,
}));

import { ProgressTracker } from '../src/shared/progress-tracker.js';

/** jsdom has no matchMedia, and the tracker keys its layout off `(hover: none) and (pointer: coarse)`. */
function setTouchDevice(isTouch) {
    window.matchMedia = (query) => ({ matches: isTouch && /pointer:\s*coarse/.test(query), media: query });
}

let tracker;
const panel = () => document.getElementById('VectFox_progress_panel');
const part = name => panel().querySelector(`[data-progress-part="${name}"]`);
const isShown = element => element.style.display !== 'none';
const shownPills = () => ['items', 'units', 'found', 'time', 'speed'].map(part).filter(isShown).map(pill => pill.textContent);
const click = action => panel().querySelector(`[data-progress-action="${action}"]`).click();

beforeEach(() => {
    document.body.innerHTML = '';
    setTouchDevice(false);
});

afterEach(() => {
    tracker?.stopTimeUpdater();
    tracker = undefined;
    document.body.innerHTML = '';
});

describe('the progress panel', () => {
    it('floats in the corner as a DNA card, and on a touch screen sits over a backdrop', () => {
        tracker = new ProgressTracker();
        tracker.show('EventBase Extraction', 10, 'Windows');
        expect(panel().classList.contains('vfx-ui')).toBe(true);
        expect(panel().classList.contains('is-touch')).toBe(false);
        expect(isShown(panel())).toBe(true);

        document.body.innerHTML = '';
        setTouchDevice(true);
        tracker.stopTimeUpdater();
        tracker = new ProgressTracker();
        tracker.show('EventBase Catch-Up', 26, 'Windows');
        expect(tracker.isTouchLayout).toBe(true);
        expect(panel().classList.contains('is-touch')).toBe(true);
    });

    it('counts an EventBase run in windows, messages and events, with units on its speed', () => {
        tracker = new ProgressTracker();
        tracker.show('EventBase Extraction', 6, 'Windows', { unitLabel: 'Messages', foundLabel: 'Events' });
        tracker.updateEmbeddingProgress(0, 13);
        tracker.stats.lastBatchStartTime = Date.now() - 2000;
        tracker.updateEmbeddingProgress(6, 13);
        tracker.updateChunks(4);
        tracker.updateProgress(3, '4 events found, processing windows...');

        expect(part('title').textContent).toBe('EventBase Extraction');
        expect(part('status').textContent).toBe('4 events found, processing windows...');
        expect(part('percent').textContent).toBe('46%');
        expect(part('bar').value).toBe(46);
        const pills = shownPills();
        expect(pills.slice(0, 3)).toEqual(['Windows 3 / 6', 'Messages 6 of 13', 'Events 4']);
        expect(pills[3]).toMatch(/^\d+\.\d s$/);
        expect(pills[4]).toMatch(/^\d+\.\d messages\/s$/);
    });

    it('says a count once when the items are the units, as a links run counts events', () => {
        tracker = new ProgressTracker();
        tracker.show('Linking story events', 10, 'Events', { unitLabel: 'Events' });
        tracker.updateProgress(3);
        tracker.updateEmbeddingProgress(3, 10);
        expect(shownPills().filter(text => text.startsWith('Events'))).toEqual(['Events 3 / 10']);
    });

    it('moves the bar with its units before the first item is done, and says it is past starting', () => {
        tracker = new ProgressTracker();
        tracker.show('LoreBase keys and vectors', 83, 'Entries', { unitLabel: 'Entries' });
        tracker.updateEmbeddingProgress(83, 166);
        expect(part('percent').textContent).toBe('50%');
        expect(part('status').textContent).toBe('Processing…');
        expect(shownPills().filter(text => text.startsWith('Entries'))).toEqual(['Entries 0 / 83']);
    });

    it('shows Stop while a run can stop, Stopping once asked, and stops through its handler', () => {
        tracker = new ProgressTracker();
        const stop = vi.fn();
        tracker.show('EventBase Extraction', 6, 'Windows');
        expect(isShown(part('stop'))).toBe(false);
        tracker.setCancelHandler(stop);
        expect(isShown(part('stop'))).toBe(true);

        click('stop');
        expect(stop).toHaveBeenCalledTimes(1);
        expect(part('stop').textContent).toContain('Stopping…');
        expect(part('stop').querySelector('button').disabled).toBe(true);
        expect(part('status').textContent).toBe('Stopping…');
    });

    it('keeps the verdict on the panel until the user closes it, through a repaint', () => {
        tracker = new ProgressTracker();
        tracker.show('EventBase Extraction', 6, 'Windows');
        tracker.setCancelHandler(() => {});
        tracker.complete(true, 'EventBase: extracted 9 event(s) from 6 window(s); 1 message waits for the next window');
        tracker.updateProgress(6);

        expect(part('status').textContent).toMatch(/^EventBase: extracted 9 event\(s\) from 6 window\(s\); 1 message waits for the next window \(\d+\.\d s\)$/);
        expect(panel().dataset.progressOutcome).toBe('success');
        expect(part('bar').value).toBe(100);
        expect(isShown(part('stop'))).toBe(false);
        expect(isShown(panel())).toBe(true);

        click('close');
        expect(isShown(panel())).toBe(false);
        expect(tracker.isVisible).toBe(false);
        expect(tracker.reopen()).toBe(true);
        expect(part('status').textContent).toContain('1 message waits for the next window');
    });

    it('keeps its title and the time it took when closed and opened again later', () => {
        vi.useFakeTimers();
        try {
            tracker = new ProgressTracker();
            tracker.show('EventBase Extraction', 2, 'Windows');
            vi.advanceTimersByTime(12000);
            tracker.complete(true, 'Done');
            click('close');
            vi.advanceTimersByTime(600000);
            tracker.reopen();
            expect(part('title').textContent).toBe('EventBase Extraction');
            expect(part('time').textContent).toBe('12.0 s');
        } finally {
            vi.useRealTimers();
        }
    });

    it('ends a stopped run cleanly, so a reopened panel is not left frozen with its timer running', () => {
        vi.useFakeTimers();
        try {
            tracker = new ProgressTracker();
            tracker.show('Reading import file', 100, 'Read');
            tracker.updateProgress(40, '2 MiB of 5 MiB');
            tracker.setCancelHandler(() => {});
            click('stop');
            expect(part('status').textContent).toBe('Stopping…');

            tracker.complete(false, 'Import stopped');
            expect(tracker.isComplete).toBe(true);
            expect(tracker.isCancelling).toBe(false);
            expect(tracker.timeIntervalId).toBeNull();
            click('close');
            vi.advanceTimersByTime(5000);

            expect(tracker.reopen()).toBe(true);
            expect(part('status').textContent).toMatch(/^Import stopped \(\d+\.\d s\)$/);
            expect(isShown(part('stop'))).toBe(false);
            const stoppedAt = part('time').textContent;
            vi.advanceTimersByTime(5000);
            expect(part('time').textContent).toBe(stoppedAt);
        } finally {
            vi.useRealTimers();
        }
    });

    it('still says Stopping when closed and opened again meanwhile, and stops once', () => {
        const stop = vi.fn();
        tracker = new ProgressTracker();
        tracker.show('EventBase Extraction', 2, 'Windows');
        tracker.setCancelHandler(stop);
        click('stop');
        click('close');
        tracker.reopen();
        expect(part('status').textContent).toBe('Stopping…');
        expect(panel().querySelector('[data-progress-action="stop"]')).toBeNull();
        tracker.requestCancel();
        expect(stop).toHaveBeenCalledTimes(1);
    });

    it('lists the errors a run met as text, never as markup', () => {
        tracker = new ProgressTracker();
        tracker.show('Importing Collection', 3, 'Steps');
        tracker.addError('<img src=x onerror=alert(1)> refused');
        expect(isShown(part('errors'))).toBe(true);
        expect(part('errors').querySelector('img')).toBeNull();
        expect(part('errors').textContent).toContain('<img src=x onerror=alert(1)> refused');
    });

    it('starts the next run clean: no verdict, no errors, no item line', () => {
        tracker = new ProgressTracker();
        tracker.show('Importing Collection', 3, 'Steps');
        tracker.updateCurrentItem('vf_lorebook_harbor');
        tracker.addError('refused');
        tracker.complete(false, 'Import failed');
        tracker.show('Exporting Collection', 3, 'Steps');

        expect(panel().dataset.progressOutcome).toBeUndefined();
        expect(isShown(part('errors'))).toBe(false);
        expect(isShown(part('current'))).toBe(false);
        expect(part('status').textContent).toBe('Starting…');
    });

    it('never touches the content-vectorizer dialog, so the headless catch-up cannot strand on it', () => {
        const stray = document.createElement('div');
        stray.id = 'vectfox_content_vectorizer';
        stray.style.display = 'none';
        document.body.appendChild(stray);
        setTouchDevice(true);
        tracker = new ProgressTracker();
        tracker.show('EventBase Catch-Up', 26, 'Windows');
        tracker.complete(true, 'done');
        click('close');
        expect(document.getElementById('vectfox_content_vectorizer').style.display).toBe('none');
    });
});

/**
 * A popup as SillyTavern's Popup shows one: a dialog on the page, opened. jsdom has no showModal(), so the dialog
 * gets the `open` attribute showModal() sets. That an open popup hides everything outside it is the browser's top
 * layer, which jsdom does not draw.
 */
function openPopup() {
    const popup = document.createElement('dialog');
    popup.className = 'popup';
    popup.setAttribute('open', '');
    document.body.appendChild(popup);
    return popup;
}

/** What SillyTavern's Popup does first when it hides: it marks the popup closing, and removes it after its animation. */
function startClosing(popup) {
    popup.setAttribute('closing', '');
}

/** Lets a MutationObserver's callback run. */
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

describe('the progress panel over a SillyTavern popup', () => {
    it('shows inside the topmost open popup, the only place drawn above it', () => {
        const lower = openPopup();
        const upper = openPopup();
        tracker = new ProgressTracker();
        tracker.show('Linking story events', 600, 'Events');

        expect(tracker.panel.parentElement).toBe(upper);
        expect(lower.contains(tracker.panel)).toBe(false);
    });

    it('comes to the front again on reopen: into a popup opened since the run started, as the selection screen is', () => {
        tracker = new ProgressTracker();
        tracker.show('LoreBase keys', 313, 'Entries');
        expect(tracker.panel.parentElement).toBe(document.body);
        tracker.hide();
        const screen = openPopup();

        expect(tracker.reopen()).toBe(true);
        expect(tracker.panel.parentElement).toBe(screen);
        expect(isShown(tracker.panel)).toBe(true);
    });

    it('skips a popup that is closing, such as the confirm popup a run starts from', () => {
        const page = openPopup();
        const confirm = openPopup();
        startClosing(confirm);
        tracker = new ProgressTracker();
        tracker.show('Linking story events', 600, 'Events');

        expect(tracker.panel.parentElement).toBe(page);
    });

    it('moves down to the page when its popup starts closing, so removing the popup keeps it', async () => {
        const popup = openPopup();
        tracker = new ProgressTracker();
        tracker.show('Linking story events', 600, 'Events');

        startClosing(popup);
        await settle();
        expect(tracker.panel.parentElement).toBe(document.body);

        popup.removeAttribute('open');
        popup.remove();
        expect(tracker.panel.isConnected).toBe(true);
    });

    it('moves to the popup underneath when the top one closes', async () => {
        const lower = openPopup();
        const upper = openPopup();
        tracker = new ProgressTracker();
        tracker.show('Linking story events', 600, 'Events');

        startClosing(upper);
        await settle();
        expect(tracker.panel.parentElement).toBe(lower);

        startClosing(lower);
        await settle();
        expect(tracker.panel.parentElement).toBe(document.body);
    });

    it('stays on the page when no popup is open', () => {
        tracker = new ProgressTracker();
        tracker.show('EventBase Extraction', 10, 'Windows');

        expect(tracker.panel.parentElement).toBe(document.body);
    });

    it('puts the touch layout inside the popup too', () => {
        setTouchDevice(true);
        const popup = openPopup();
        tracker = new ProgressTracker();
        tracker.show('Linking story events', 600, 'Events');

        expect(tracker.panel.classList.contains('is-touch')).toBe(true);
        expect(tracker.panel.parentElement).toBe(popup);
    });
});

describe('a run owning the progress panel', () => {
    // Bug EB-05: a pass or auto-sync that ended late overwrote the title, Stop and verdict of the run on the panel.
    it('keeps the panel, Stop and verdict of the run that holds it, not of an older run', () => {
        tracker = new ProgressTracker();
        const first = tracker.show('Entity-Lore', 4, 'Entries');
        const firstStop = vi.fn();
        first.setCancelHandler(firstStop);
        const second = tracker.show('Linking story events', 10, 'Events');
        const secondStop = vi.fn();
        second.setCancelHandler(secondStop);

        first.updateProgress(2, 'older status');
        first.addError('older error');
        first.clearCancelHandler();
        first.complete(false, 'older verdict');

        expect(part('title').textContent).toBe('Linking story events');
        expect(part('status').textContent).not.toContain('older status');
        expect(part('status').textContent).not.toContain('older verdict');
        expect(panel().dataset.progressOutcome).toBeUndefined();
        expect(tracker.isComplete).toBe(false);
        expect(isShown(part('stop'))).toBe(true);
        click('stop');
        expect(secondStop).toHaveBeenCalledTimes(1);
        expect(firstStop).not.toHaveBeenCalled();

        second.complete(true, '1 entry written');
        expect(part('status').textContent).toContain('1 entry written');
        expect(panel().dataset.progressOutcome).toBe('success');
    });

    it('ignores a run that never took the panel while the run that took it still goes', () => {
        tracker = new ProgressTracker();
        const owned = tracker.show('Entity-Lore', 4, 'Entries');
        const stop = vi.fn();
        owned.setCancelHandler(stop);

        // An auto-sync that shows no panel and ends: its calls without a handle must not replace the owner's words,
        // Stop or verdict.
        tracker.setCancelHandler(() => { throw new Error('background stop'); });
        tracker.updateProgress(3, 'Auto-sync status');
        tracker.addError('auto-sync failed');
        tracker.clearCancelHandler();
        tracker.complete(false, 'Auto-sync stopped before the reply');

        expect(part('title').textContent).toBe('Entity-Lore');
        expect(part('status').textContent).not.toContain('Auto-sync');
        expect(tracker.isComplete).toBe(false);
        expect(isShown(part('stop'))).toBe(true);
        click('stop');
        expect(stop).toHaveBeenCalledTimes(1);
        owned.complete(true, '1 entry written');
        expect(panel().dataset.progressOutcome).toBe('success');
    });

    it('keeps callers without a handle working: show returns one, and direct calls still drive the panel', () => {
        tracker = new ProgressTracker();
        const handle = tracker.show('EventBase Extraction', 6, 'Windows');
        expect(handle).toBeTruthy();
        tracker.setCancelHandler(() => {});
        tracker.updateProgress(3, '3 windows read');
        expect(part('status').textContent).toBe('3 windows read');
        tracker.complete(true, 'Done');
        expect(part('status').textContent).toContain('Done');
        expect(tracker.hasActiveRun()).toBe(false);
    });

    it('says a run is active until it ends, so a background run can leave its panel alone', () => {
        tracker = new ProgressTracker();
        expect(tracker.hasActiveRun()).toBe(false);
        const run = tracker.show('Entity-Lore', 2, 'Entries');
        expect(tracker.hasActiveRun()).toBe(true);
        run.complete(true, 'Done');
        expect(tracker.hasActiveRun()).toBe(false);
    });

    it('hides Stop and drops the handler when the run completes through its handle', () => {
        tracker = new ProgressTracker();
        const handle = tracker.show('EventBase Extraction', 2, 'Windows');
        const stop = vi.fn();
        handle.setCancelHandler(stop);
        expect(isShown(part('stop'))).toBe(true);

        handle.complete(true, 'Done');
        expect(tracker.cancelHandler).toBeNull();
        expect(isShown(part('stop'))).toBe(false);
        tracker.requestCancel();
        expect(stop).not.toHaveBeenCalled();
    });

    it('starts the next run with no Stop handler left from the run before', () => {
        tracker = new ProgressTracker();
        const staleStop = vi.fn();
        const stale = tracker.show('Linking story events', 10, 'Events');
        stale.setCancelHandler(staleStop);

        const next = tracker.show('Exporting Collection', 3, 'Steps');
        expect(tracker.cancelHandler).toBeNull();
        expect(isShown(part('stop'))).toBe(false);
        tracker.requestCancel();
        expect(staleStop).not.toHaveBeenCalled();

        const nextStop = vi.fn();
        next.setCancelHandler(nextStop);
        click('stop');
        expect(nextStop).toHaveBeenCalledTimes(1);
        expect(staleStop).not.toHaveBeenCalled();
    });
});
