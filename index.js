// Compatibility entry point: some TauriTavern versions resolve the manifest's
// JS field only from the extension root. The real bootstrap lives in src/.
// The manifest's "update" hook names an export of this file, so it is passed on.
export { onUpdate } from './src/index.js';
