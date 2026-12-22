// abortable-wait.js — a timed wait that a stop ends early.

/**
 * Waits `delayMs`, ending at once when `abortSignal` aborts or has aborted already. It never
 * rejects: a caller that must stop checks `abortSignal.aborted` after it.
 *
 * @param {number} delayMs - how long to wait, in ms
 * @param {AbortSignal|null} [abortSignal] - the stop that ends the wait early
 * @returns {Promise<void>}
 */
export function waitUnlessAborted(delayMs, abortSignal = null) {
    return new Promise((resolve) => {
        if (abortSignal?.aborted) {
            resolve();
            return;
        }
        let timer = null;
        const endEarly = () => {
            clearTimeout(timer);
            resolve();
        };
        // The listener goes on first, so a stop that comes while the timer is being set still ends the wait.
        abortSignal?.addEventListener('abort', endEarly, { once: true });
        timer = setTimeout(() => {
            abortSignal?.removeEventListener('abort', endEarly);
            resolve();
        }, delayMs);
    });
}

/**
 * Waits for work until a signal aborts, whichever comes first. The work itself goes on.
 * @template T
 * @param {Promise<T>} work
 * @param {AbortSignal|null} signal - null: waits for the work alone
 * @returns {Promise<T|undefined>} What the work gives, or undefined once the signal aborted
 */
export async function settledUnlessAborted(work, signal) {
    if (!signal) return work;
    let stopWaiting;
    const aborted = new Promise(resolve => {
        stopWaiting = () => resolve(undefined);
        if (signal.aborted) stopWaiting();
        else signal.addEventListener('abort', stopWaiting, { once: true });
    });
    try {
        return await Promise.race([work, aborted]);
    } finally {
        signal.removeEventListener('abort', stopWaiting);
    }
}
