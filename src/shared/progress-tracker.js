/**
 * ============================================================================
 * VectFox PROGRESS TRACKER
 * ============================================================================
 * The progress panel a long run shows (progress-tracker-markup.js draws it): its title, Stop and close, a status line
 * over the bar, and pills for the items done, the units written, what was found, the time and the speed. The panel
 * stays after the run ends, until the user closes it; the Action page's Progress button shows it again.
 *
 * @author VectFox
 * ============================================================================
 */

import { log } from '../sillytavern/log.js';
import { placeOnTopmostModalLayer } from '../sillytavern/popup.js';
import { PROGRESS_PANEL_ID, PROGRESS_PILLS, progressErrorsMarkup, progressPanelMarkup, stopButtonMarkup } from './progress-tracker-markup.js';
import { setShown as showPart } from './gui-dna/gene-behaviours.js';

/** How often the time pill counts on. */
const TIME_TICK_MS = 250;

/** A speed taken over less time than this is a queue flushing at once, not work, so the run's average stands in. */
const MIN_BATCH_TIME_MS = 100;

const DEFAULT_UNIT_LABEL = 'Chunks';

const freshStats = (totalItems) => ({
    totalItems,
    processedItems: 0,
    currentBatch: 0,
    totalBatches: 0,
    totalChunks: 0,
    embeddedChunks: 0,
    totalChunksToEmbed: 0,
    startTime: Date.now(),
    // When the run ended, so the time stands still from then on.
    endTime: null,
    lastBatchTime: null,
    lastBatchSize: 0,
    lastBatchStartTime: Date.now(),
    errors: [],
});

function setText(element, text) {
    if (element && element.textContent !== text) element.textContent = text;
}

/**
 * Progress Tracker - Manages progress panel UI
 */
export class ProgressTracker {
    constructor() {
        this.panel = null;
        // On a touch screen the card sits over a backdrop covering the page; elsewhere it floats in the corner.
        this.isTouchLayout = false;
        this.isVisible = false;
        this.currentOperation = null;
        this.timeIntervalId = null;
        this.isComplete = false;
        this.completedSuccess = false;
        // The verdict complete() wrote, which stands on the status line however often the panel repaints after.
        this.finalStatus = '';
        this.isCancelling = false;
        this.cancelHandler = null;
        // The run that owns the panel (a symbol, one per show()) and whether it has claimed the panel through its
        // handle: once it has, calls without a token from another run are ignored (see _acceptsOwner).
        this.owner = null;
        this.isOwnerProtected = false;
        this.labels = { itemLabel: 'Progress', unitLabel: DEFAULT_UNIT_LABEL, foundLabel: '' };
        this.elements = null;
        this.stats = freshStats(0);
    }

    /**
     * Show the panel for a new run.
     *
     * @param {string} operation - The run's title, such as "EventBase Extraction"
     * @param {number} totalItems - How many items the run has
     * @param {string} itemLabel - What an item is: "Windows", "Steps", "Events"
     * @param {{unitLabel?: string, foundLabel?: string}} [labels] - unitLabel names what updateEmbeddingProgress counts
     *   ("Chunks" unless said; "Messages" on EventBase); foundLabel, when given, names what updateChunks counts ("Events")
     */
    show(operation, totalItems = 0, itemLabel = 'Progress', { unitLabel = DEFAULT_UNIT_LABEL, foundLabel = '' } = {}) {
        const owner = Symbol('progress-run');
        this.owner = owner;
        this.isOwnerProtected = false;
        this.currentOperation = operation;
        this.isComplete = false;
        this.completedSuccess = false;
        this.finalStatus = '';
        this.isCancelling = false;
        // A new run never inherits the previous run's Stop: it wires its own handler or has none.
        this.cancelHandler = null;
        this.labels = { itemLabel, unitLabel, foundLabel };
        this.stats = freshStats(totalItems);

        if (!this.panel) this.createPanel();
        // Last on the topmost open popup, so a run started from a popup shows above it, else last on the page, so it
        // layers above any ST panel opened after it
        placeOnTopmostModalLayer(this.panel);
        this.panel.removeAttribute('data-progress-outcome');
        showPart(this.elements.errors, false);
        showPart(this.elements.current, false);

        this.startTimeUpdater();
        showPart(this.panel, true);
        this.isVisible = true;
        this.updateDisplay();
        this.refreshCancelButton();
        return this._panelFor(owner);
    }

    /**
     * A handle on the panel for the run that just took it (show's return): its calls carry that run's token, so once
     * another run takes the panel this one no longer changes its title, numbers, Stop or verdict. Callers that ignore
     * the handle and keep calling the tracker directly keep working as before.
     * @param {symbol} owner
     * @returns {object}
     */
    _panelFor(owner) {
        return {
            setCancelHandler: handler => this.setCancelHandler(handler, owner),
            clearCancelHandler: () => this.clearCancelHandler(owner),
            updateProgress: (processedItems, status = '') => this.updateProgress(processedItems, status, owner),
            updateBatch: (currentBatch, totalBatches) => this.updateBatch(currentBatch, totalBatches, owner),
            updateChunks: totalChunks => this.updateChunks(totalChunks, owner),
            updateEmbeddingProgress: (embeddedChunks, totalChunksToEmbed) => this.updateEmbeddingProgress(embeddedChunks, totalChunksToEmbed, owner),
            updateCurrentItem: text => this.updateCurrentItem(text, owner),
            addError: error => this.addError(error, owner),
            complete: (success, message = '') => this.complete(success, message, owner),
            /** Whether this run still owns the panel (no other run called show() since). */
            isCurrent: () => this.owner === owner,
        };
    }

    /**
     * Whether a call belongs to the run that owns the panel. A handle's call carries its run's token and is ignored
     * once another run took the panel. A call without a token keeps working for older callers while the owning run is
     * unprotected; once that run has shown its token, a call without one is ignored, so a background run that never
     * showed a panel (an auto-sync ending, for one) cannot overwrite the panel, Stop or verdict of the run the player
     * is watching. setCancelHandler is the one exception, and only once that run ended: a new run may wire its Stop
     * before show() (content-vectorizer's startRun), as it always could.
     * @param {symbol|undefined} owner
     * @param {{allowWhenComplete?: boolean}} [options]
     * @returns {boolean}
     */
    _acceptsOwner(owner, { allowWhenComplete = false } = {}) {
        if (owner === undefined || owner === null) {
            if (!this.isOwnerProtected) return true;
            return allowWhenComplete && this.isComplete;
        }
        if (owner !== this.owner) return false;
        this.isOwnerProtected = true;
        return true;
    }

    /** Whether a run owns the panel and has not ended yet, so a background run should leave it alone. */
    hasActiveRun() {
        return this.owner !== null && !this.isComplete;
    }

    /**
     * Hide the panel, which reopen() shows again as it stands: its title, its Stopping and its Stop handler are kept.
     */
    hide() {
        showPart(this.panel, false);
        this.isVisible = false;
        this.refreshCancelButton();
    }

    /**
     * Set cancellation callback for the current operation.
     * @param {Function|null} handler - Callback invoked when user clicks Stop
     * @param {symbol} [owner] - The run's token, from its panel handle; a stale run's call is ignored
     */
    setCancelHandler(handler, owner) {
        if (!this._acceptsOwner(owner, { allowWhenComplete: true })) return;
        this.cancelHandler = typeof handler === 'function' ? handler : null;
        this.refreshCancelButton();
    }

    /**
     * Clear cancellation callback.
     * @param {symbol} [owner] - The run's token, from its panel handle; a stale run's call is ignored
     */
    clearCancelHandler(owner) {
        if (!this._acceptsOwner(owner)) return;
        this.cancelHandler = null;
        this.refreshCancelButton();
    }

    /**
     * Trigger cancellation for the active operation.
     */
    requestCancel() {
        if (!this.cancelHandler || this.isComplete || this.isCancelling) return;
        this.isCancelling = true;
        this.updateDisplay('Stopping…');

        try {
            this.cancelHandler();
        } catch (error) {
            log.warn('[ProgressTracker] Stop failed:', error);
            this.addError(`Stop failed: ${error?.message || error}`);
            this.isCancelling = false;
        }

        this.refreshCancelButton();
    }

    /**
     * Show Stop while a run that can stop is on the panel, and Stopping once asked.
     */
    refreshCancelButton() {
        const slot = this.elements?.stop;
        if (!slot) return;
        const canStop = Boolean(this.cancelHandler) && this.isVisible && !this.isComplete;
        showPart(slot, canStop);
        const isStoppingShown = slot.querySelector('[data-progress-action="stop"]') === null;
        if (canStop && isStoppingShown !== this.isCancelling) slot.innerHTML = stopButtonMarkup({ isStopping: this.isCancelling });
    }

    /**
     * Update progress
     * @param {number} processedItems - Number of items processed so far
     * @param {string} status - Current status message
     * @param {symbol} [owner] - The run's token, from its panel handle; a stale run's call is ignored
     */
    updateProgress(processedItems, status = '', owner) {
        if (!this._acceptsOwner(owner)) return;
        this.stats.processedItems = processedItems;
        this.updateDisplay(status);
    }

    /**
     * Update batch progress
     * @param {number} currentBatch - Current batch number
     * @param {number} totalBatches - Total number of batches
     * @param {symbol} [owner] - The run's token, from its panel handle; a stale run's call is ignored
     */
    updateBatch(currentBatch, totalBatches, owner) {
        if (!this._acceptsOwner(owner)) return;
        this.stats.currentBatch = currentBatch;
        this.stats.totalBatches = totalBatches;
        this.updateDisplay();
    }

    /**
     * Update what the run found or made: the chunks a collection holds, or the events EventBase found (foundLabel).
     * @param {number} totalChunks
     * @param {symbol} [owner] - The run's token, from its panel handle; a stale run's call is ignored
     */
    updateChunks(totalChunks, owner) {
        if (!this._acceptsOwner(owner)) return;
        this.stats.totalChunks = totalChunks;
        this.updateDisplay();
    }

    /**
     * Update how many units are written of how many, which the bar and the speed follow.
     * @param {number} embeddedChunks - Units written so far
     * @param {number} totalChunksToEmbed - Units to write
     * @param {symbol} [owner] - The run's token, from its panel handle; a stale run's call is ignored
     */
    updateEmbeddingProgress(embeddedChunks, totalChunksToEmbed, owner) {
        if (!this._acceptsOwner(owner)) return;
        log.verbose(`[ProgressTracker] updateEmbeddingProgress: ${embeddedChunks}/${totalChunksToEmbed}`);
        const batchSize = embeddedChunks - (this.stats.embeddedChunks || 0);
        if (batchSize > 0 && this.stats.lastBatchStartTime) {
            const now = Date.now();
            this.stats.lastBatchTime = now - this.stats.lastBatchStartTime;
            this.stats.lastBatchSize = batchSize;
            this.stats.lastBatchStartTime = now;
        }
        this.stats.embeddedChunks = embeddedChunks;
        this.stats.totalChunksToEmbed = totalChunksToEmbed;
        this.updateDisplay();
    }

    /**
     * Show the item at work under the pills, such as the collection a run writes; empty hides it.
     * @param {string} text
     * @param {symbol} [owner] - The run's token, from its panel handle; a stale run's call is ignored
     */
    updateCurrentItem(text, owner) {
        if (!this._acceptsOwner(owner)) return;
        setText(this.elements?.current, text || '');
        showPart(this.elements?.current, Boolean(text));
    }

    /**
     * Add error to tracker
     * @param {string} error - Error message
     * @param {symbol} [owner] - The run's token, from its panel handle; a stale run's call is ignored
     */
    addError(error, owner) {
        if (!this._acceptsOwner(owner)) return;
        this.stats.errors.push({ message: String(error), timestamp: Date.now() });
        if (this.elements?.errors) {
            this.elements.errors.innerHTML = progressErrorsMarkup(this.stats.errors.map(each => each.message));
            showPart(this.elements.errors, true);
        }
    }

    /**
     * End the run on the panel, which stays until the user closes it. A stale run's verdict is ignored.
     * @param {boolean} success - Whether operation succeeded
     * @param {string} message - Completion message
     * @param {symbol} [owner] - The run's token, from its panel handle
     */
    complete(success, message = '', owner) {
        if (!this._acceptsOwner(owner)) return;
        this.isComplete = true;
        this.completedSuccess = success;
        this.isCancelling = false;
        this.clearCancelHandler(owner);
        this.stopTimeUpdater();

        this.stats.endTime = Date.now();
        const seconds = this.elapsedSeconds().toFixed(1);
        const words = message || (success ? 'Done' : 'Failed');
        this.panel?.setAttribute('data-progress-outcome', success ? 'success' : 'failure');
        this.finalStatus = `${words} (${seconds} s)`;
        this.updateDisplay();
    }

    /**
     * Show the panel again, in front: after it was closed, or when a run still going should be seen.
     * @returns {boolean} true if there was a panel to show
     */
    reopen() {
        if (!this.panel) return false;
        // Last on the topmost open popup, as show() places it, so it is in front of whatever opened since.
        placeOnTopmostModalLayer(this.panel);
        showPart(this.panel, true);
        this.isVisible = true;
        this.updateDisplay();
        this.refreshCancelButton();
        return true;
    }

    /**
     * Build the panel once; later runs reuse it.
     */
    createPanel() {
        this.isTouchLayout = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
        // A panel a previous load left behind goes, so its handlers do not answer twice.
        document.getElementById(PROGRESS_PANEL_ID)?.remove();

        const template = document.createElement('template');
        template.innerHTML = progressPanelMarkup({ isTouchLayout: this.isTouchLayout });
        this.panel = template.content.firstElementChild;
        document.body.appendChild(this.panel);

        const part = name => this.panel.querySelector(`[data-progress-part="${name}"]`);
        this.elements = {
            title: part('title'),
            stop: part('stop'),
            status: part('status'),
            percent: part('percent'),
            bar: part('bar'),
            current: part('current'),
            errors: part('errors'),
            pills: Object.fromEntries(PROGRESS_PILLS.map(name => [name, part(name)])),
        };

        this.panel.addEventListener('click', (event) => {
            const action = event.target.closest('[data-progress-action]')?.dataset.progressAction;
            if (action === 'stop') this.requestCancel();
            else if (action === 'close') this.hide();
        });
    }

    /** The bar's share done: the units written when the run counts them, else its items. */
    percentDone() {
        if (this.isComplete && this.completedSuccess) return 100;
        const { embeddedChunks, totalChunksToEmbed, processedItems, totalItems } = this.stats;
        if (totalChunksToEmbed > 0) return Math.round((embeddedChunks / totalChunksToEmbed) * 100);
        if (totalItems > 0) return Math.round((processedItems / totalItems) * 100);
        return 0;
    }

    /** How long the run has gone on, or took. */
    elapsedSeconds() {
        return ((this.stats.endTime ?? Date.now()) - this.stats.startTime) / 1000;
    }

    /**
     * Units written a second: over the last batch, or the run's average when that batch took no real time. Under a
     * second in, an average says nothing, so there is none.
     */
    unitsPerSecond() {
        const { lastBatchTime, lastBatchSize, embeddedChunks } = this.stats;
        if (lastBatchTime >= MIN_BATCH_TIME_MS && lastBatchSize > 0) return lastBatchSize / (lastBatchTime / 1000);
        const elapsed = this.elapsedSeconds();
        return embeddedChunks > 0 && elapsed >= 1 ? embeddedChunks / elapsed : 0;
    }

    /** What each pill says, '' for a pill with nothing to say. */
    pillTexts() {
        const { itemLabel, unitLabel, foundLabel } = this.labels;
        const { totalItems, processedItems, totalChunks, embeddedChunks, totalChunksToEmbed } = this.stats;
        const units = totalChunksToEmbed > 0 ? `${unitLabel} ${embeddedChunks} of ${totalChunksToEmbed}`
            : (!foundLabel && totalChunks > 0 ? `${unitLabel} ${totalChunks}` : '');
        const speed = this.unitsPerSecond();
        return {
            items: totalItems > 0 ? `${itemLabel} ${processedItems} / ${totalItems}` : '',
            // A run whose items are its units says it once.
            units: unitLabel === itemLabel ? '' : units,
            found: foundLabel ? `${foundLabel} ${totalChunks}` : '',
            time: `${this.elapsedSeconds().toFixed(1)} s`,
            speed: speed > 0 ? `${speed.toFixed(1)} ${unitLabel.toLowerCase()}/s` : '',
        };
    }

    /**
     * Paint the panel from the run's numbers.
     * @param {string} statusOverride - Words for the status line instead of the ones the numbers give
     */
    updateDisplay(statusOverride = '') {
        if (!this.panel || !this.isVisible || !this.elements) return;
        const els = this.elements;
        const percent = this.percentDone();
        setText(els.title, this.currentOperation || 'VectFox Progress');
        setText(els.status, statusOverride || this.finalStatus || this.generateStatusMessage());
        setText(els.percent, `${percent}%`);
        if (els.bar.value !== percent) els.bar.value = percent;
        const texts = this.pillTexts();
        for (const name of PROGRESS_PILLS) {
            setText(els.pills[name], texts[name]);
            showPart(els.pills[name], Boolean(texts[name]));
        }
    }

    /**
     * Generate status message based on current state
     */
    generateStatusMessage() {
        const { processedItems, totalItems, totalChunksToEmbed, embeddedChunks, currentBatch, totalBatches } = this.stats;
        if (this.isCancelling) return 'Stopping…';
        // A run whose units move before its first item is done has started.
        if (processedItems === 0 && !embeddedChunks) return 'Starting…';
        if (totalChunksToEmbed > 0) return embeddedChunks < totalChunksToEmbed ? 'Processing…' : 'Finishing…';
        if (processedItems >= totalItems) return 'Finishing…';
        if (totalBatches > 0) return `Batch ${currentBatch} of ${totalBatches}`;
        return 'Processing…';
    }

    /**
     * Count the time pill on while the run goes.
     */
    startTimeUpdater() {
        this.stopTimeUpdater();
        this.timeIntervalId = setInterval(() => {
            if (this.isVisible && !this.isComplete) setText(this.elements?.pills.time, this.pillTexts().time);
        }, TIME_TICK_MS);
    }

    stopTimeUpdater() {
        if (this.timeIntervalId) {
            clearInterval(this.timeIntervalId);
            this.timeIntervalId = null;
        }
    }
}

// Export singleton instance
export const progressTracker = new ProgressTracker();
