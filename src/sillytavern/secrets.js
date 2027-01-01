// secrets.js — SillyTavern's secret store: the key names, which keys are set, and reading, writing and deleting them.
// Re-exports only: the rest of VectFox imports these here, never from SillyTavern (tools/check-host-imports.mjs).
// SillyTavern 1.19.0's writeSecret answers the saved key's ID or null; on TauriTavern writeSecret, deleteSecret and
// readSecretState reject when their request or the following state refresh fails, so callers catch and report it.
export { SECRET_KEYS, deleteSecret, readSecretState, secret_state, writeSecret } from '../../../../../secrets.js';
