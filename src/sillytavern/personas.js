// personas.js — the names of this account's personas, apart from user.js, whose account handle comes from a host module
// the memory block's code does not need.
import { getContext } from '../../../../../extensions.js';

/**
 * The names of this account's personas, the one in use first, each once: SillyTavern's persona list
 * (power_user.personas) and the name in use (name1), which a page with no persona saved still has.
 *
 * @returns {string[]}
 */
export function accountPersonaNames() {
    const context = getContext();
    const names = [context?.name1, ...Object.values(context?.powerUserSettings?.personas ?? {})];
    return [...new Set(names.filter(name => typeof name === 'string' && name.trim()))];
}
