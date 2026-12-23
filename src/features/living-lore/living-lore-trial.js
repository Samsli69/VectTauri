/**
 * The trial of Jev on made-up cases (living-lore-trial-core.js), from the WorldInfo page's Living lorebook card: it asks
 * the profile chosen for Jev, once the user says yes to the number of requests. No chat, lorebook or stored event is
 * read, sent or written, so it runs with the living lorebook off and with no chat open.
 */
import { log } from '../../sillytavern/log.js';
import { confirmPopup } from '../../sillytavern/popup.js';
import { extension_settings } from '../../sillytavern/settings.js';
import { CallQueue } from '../../shared/call-queue.js';
import { INPUT_FILTER_REFUSAL, JEV_PROFILE_SETTING, askJevInTurn, resolveJevConnection } from '../lorebase/index.js';
import { answersOf, trialReport, trialRequests } from './living-lore-trial-core.js';

const REQUESTS_AT_ONCE = 3;
let isRunning = false;

/** Every request's answers, in the cases' order. The first failure cancels the others, and is thrown. */
async function askAll(jev, requests, onProgress) {
    const stop = new AbortController();
    const queue = new CallQueue({ callsAtOnce: REQUESTS_AT_ONCE });
    let [done, usd, blockedCount] = [0, null, 0];
    const answerOne = async (request) => {
        try {
            const answer = await askJevInTurn(jev, request.asked.state, request.asked.questions, { signal: stop.signal });
            if (Number.isFinite(answer.usd)) usd = (usd ?? 0) + answer.usd;
            return answersOf(request, answer.yes);
        } catch (error) {
            if (error?.kind !== INPUT_FILTER_REFUSAL) {
                stop.abort(error);
                throw error;
            }
            blockedCount += 1;
            return [];
        } finally {
            done += 1;
            // One in flight when the trial stopped ends after it.
            if (!stop.signal.aborted) onProgress(done, requests.length);
        }
    };
    let answers;
    try {
        answers = await Promise.all(requests.map(request => queue.run(() => answerOne(request), { signal: stop.signal })));
    } catch (error) {
        // A request still waiting its turn ends before the one that failed, and says only that it was stopped.
        throw stop.signal.reason ?? error;
    }
    return trialReport(answers.flat(), { usd, blockedCount });
}

/**
 * Try Jev on the made-up cases, once the user says yes.
 * @param {(done: number, total: number) => void} [onProgress]
 * @returns {Promise<{problem: string|null, report: ReturnType<typeof trialReport>|null}>} Neither when the user said no
 */
export async function runJevTrial(onProgress = () => {}) {
    const failed = problem => ({ problem, report: null });
    if (isRunning) return failed('A trial is running already.');
    const settings = extension_settings.vecttauri;
    if (!String(settings[JEV_PROFILE_SETTING] ?? '').trim()) return failed('Choose a Jev profile on the Main tab first.');
    const jev = resolveJevConnection(settings);
    if (!jev.ok) return failed(jev.problem);
    isRunning = true;
    try {
        const requests = trialRequests();
        const question = [{ text: `Send ${requests.length} requests to Jev, on the profile "${jev.profileName}"? They hold made-up cases only, never your chat.` }];
        if (!await confirmPopup(question, { okButton: 'Try', isCostly: true })) return failed(null);
        return { problem: null, report: await askAll(jev, requests, onProgress) };
    } catch (error) {
        log.warn('[VectTauri living lorebook] The trial of Jev stopped:', error);
        return failed(error?.message || String(error));
    } finally {
        isRunning = false;
    }
}
