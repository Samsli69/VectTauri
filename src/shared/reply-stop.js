/**
 * The user's Stop, for the memory steps SillyTavern waits for before it sends a reply: SillyTavern checks its own stop
 * only once they are done, so without this they run on, paid model calls included.
 */
import { eventSource, event_types } from '../sillytavern/events.js';
import { lastGenerationPastCommands } from './last-generation.js';

/**
 * Runs a reply's steps with a signal that aborts once the user stops that reply. A Stop pressed after another
 * generation started, such as an extension's quiet prompt, is that one's.
 * @template T
 * @param {(signal: AbortSignal) => Promise<T>} job
 * @returns {Promise<T>}
 */
export async function untilReplyStopped(job) {
    const controller = new AbortController();
    const generation = lastGenerationPastCommands();
    const onStop = () => { if (lastGenerationPastCommands() === generation) controller.abort(); };
    eventSource.on(event_types.GENERATION_STOPPED, onStop);
    try {
        return await job(controller.signal);
    } finally {
        eventSource.removeListener(event_types.GENERATION_STOPPED, onStop);
    }
}
