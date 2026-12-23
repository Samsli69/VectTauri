// features/agent-tools — VectTauri's read-only memory tools for TauriTavern's native Agent: `search_memory` and
// `where_were_we`, registered on `window.__TAURITAVERN__.api.agent.tools.register` when the host offers it and used for
// the open chat only. `src/index.js` starts registration after the public API is ready; a host without the Agent tools
// API (SillyTavern, an older TauriTavern) is left alone.
//
// Re-exports only. Code outside this folder imports the feature here, never its files (.dependency-cruiser.cjs).
export { initializeAgentTools } from './agent-tools.js';
