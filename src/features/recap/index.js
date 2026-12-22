// features/recap — "Where were we?", the wand menu's recap of what the memory holds of the open chat, and the memory receipt under
// the latest reply.
//
// Re-exports only. Code outside this folder imports the feature here, never its files (.dependency-cruiser.cjs).
export { openRecap } from './recap-dialog.js';
export { initializeMemoryReceipt } from './memory-receipt.js';
