// features/living-lore — the living lorebook (Doc/features/living-lore.md): the entries of the lorebooks a chat loads
// follow its story. Their updates are kept with the chat and sent in place of the entries' own text; no lorebook is
// written.
// src/index.js adds its text to every World Info scan (initializeLivingLoreScan) after LoreBase starts, and tells it of
// each EventBase run that ends (checkLivingLoreAfterEventBase), and of each stored event deleted or corrected
// (checkLivingEvidenceSoon). The WorldInfo page's Living lorebook card turns it on,
// checks now, and takes the user's answers. It imports EventBase, LoreBase and Entity-Lore through their barrels, none of
// which imports it: LoreBase reads the text this chat sends in src/shared/living-lore.js.
//
// Re-exports only. Code outside this folder imports the feature here, never its files (.dependency-cruiser.cjs).
export { CHECK_EVERY_EVENTS, checkEveryOf } from './living-lore-core.js';
export {
    acceptLivingUpdate, applyWaitingUpdates, checkLivingEvidenceSoon, checkLivingLoreAfterEventBase, checkLivingLoreNow, livingLoreDecider,
    livingLoreProblem, livingLoreStatus, lockLivingEntry, onLivingLoreChange, readLivingLore, rejectLivingUpdate, stopLivingLore, undoLivingUpdate,
} from './living-lore.js';
export { runJevTrial } from './living-lore-trial.js';
export { answerText, trialReportText, trialSummary } from './living-lore-trial-core.js';
export { initializeLivingLoreScan } from './living-lore-scan.js';
export { LIVING_ACTION, livingLoreListMarkup } from './living-lore-ui.js';
