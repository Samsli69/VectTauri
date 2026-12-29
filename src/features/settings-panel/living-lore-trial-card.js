/**
 * Try Jev, on the WorldInfo page's Living lorebook card: the button that asks Jev the made-up cases of the living
 * lorebook's trial, how far it is, the answers with the wrong ones first, and Copy results.
 */
import { log } from '../../sillytavern/log.js';
import { notice, resultList } from '../../shared/gui-dna/gui-dna-core.js';
import { setShown } from '../../shared/gui-dna/gene-behaviours.js';
import { toast } from '../../shared/toast.js';
import { answerText, runJevTrial, trialReportText, trialSummary } from '../living-lore/index.js';
import { LIVING_LORE_ELEMENT_ID as ID } from './worldinfo-page-markup.js';

const TITLE = 'VectTauri: Try Jev';
let report = null;
const elementOf = id => document.getElementById(id);

const progressMarkup = text => `<p class="vfx-hint">${text}</p>`;

function reportMarkup() {
    const inOrder = [...report.answers].sort((a, b) => Number(a.isRight) - Number(b.isRight));
    return resultList({ lines: trialSummary(report).map(text => ({ text })) })
        + resultList({ lines: inOrder.map(answer => ({ text: answerText(answer), status: answer.isRight ? 'success' : 'danger' })) });
}

async function tryJev() {
    const [tryButton, result] = [elementOf(ID.tryJev), elementOf(ID.trialResult)];
    report = null;
    tryButton.disabled = true;
    setShown(elementOf(ID.copyTrial), false);
    result.innerHTML = '';
    try {
        const outcome = await runJevTrial((done, total) => { result.innerHTML = progressMarkup(`Asking Jev: ${done} of ${total}.`); });
        report = outcome.report;
        if (report) result.innerHTML = reportMarkup();
        else result.innerHTML = outcome.problem ? notice({ status: 'warning', text: outcome.problem }) : '';
    } finally {
        tryButton.disabled = false;
        setShown(elementOf(ID.copyTrial), Boolean(report));
    }
}

async function copyReport() {
    try {
        await navigator.clipboard.writeText(trialReportText(report));
        toast.success('Results copied.', TITLE);
    } catch (error) {
        log.warn('[VectTauri living lorebook] The clipboard refused the results:', error);
        toast.warning(`The clipboard refused the results: ${error.message}`, TITLE);
    }
}

/** Wire the button and its copy. Called once, as the panel is mounted. */
export function bindLivingLoreTrial() {
    report = null;
    setShown(elementOf(ID.copyTrial), false);
    elementOf(ID.tryJev).addEventListener('click', () => {
        tryJev().catch(error => log.error('[VectTauri living lorebook] The trial of Jev failed:', error));
    });
    elementOf(ID.copyTrial).addEventListener('click', copyReport);
}
