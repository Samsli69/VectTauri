// user.js — the SillyTavern account this page runs as: its handle, which keeps one account's LoreBase vectors apart
// from another's in a Qdrant both use, and its personas' names, which its collection IDs name their maker by.
// The rest of VectFox imports these here, never from SillyTavern (tools/check-host-imports.mjs).
export { getCurrentUserHandle } from '../../../../../user.js';

export { accountPersonaNames } from './personas.js';
