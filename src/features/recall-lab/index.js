// features/recall-lab — Recall Lab: a labelled question bench for EventBase retrieval. The pure core validates a
// versioned dataset and computes per-question and aggregate recall metrics, the runner executes it against the open
// chat's real EventBase reply retrieval (profile A current settings, optional profile B overrides, no Agent Mode,
// Story Arc or extraction call), and the dialog on the Action page edits, runs and exports the report.
//
// Re-exports only. Code outside this folder imports the feature here, never its files (.dependency-cruiser.cjs).
export { openRecallLab } from './recall-lab-ui.js';
