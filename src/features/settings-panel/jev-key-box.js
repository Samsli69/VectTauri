/**
 * Jev's API key box (WorldInfo page, Jev group), shown in TauriTavern only. TauriTavern refuses to expose a
 * connection profile's key to the WebView, and the built-in shim calls Jev from the WebView, so the key pasted here
 * is kept in VectTauri's own store (never in SillyTavern's secrets, never in settings) and sent only to Jev.
 */

import { confirmPopup } from '../../sillytavern/popup.js';
import { log } from '../../sillytavern/log.js';
import { setShown } from '../../shared/gui-dna/gene-behaviours.js';
import { KEY_SLOTS, canKeepBuiltinKeys, forgetBuiltinKey, hasBuiltinKey, rememberBuiltinKey } from '../vector-backend/index.js';
import { toast } from '../../shared/toast.js';

const ROW_ID = 'VectFox_lorebase_jev_key_row';
const INPUT_ID = 'VectFox_lorebase_jev_apikey';
const CLEAR_ID = 'VectFox_lorebase_jev_apikey_clear';

export const JEV_KEY_PLACEHOLDER = Object.freeze({ saved: 'Saved. Paste a new key to replace it', unset: 'Not set' });

async function paintPlaceholder() {
    const input = document.getElementById(INPUT_ID);
    if (!input) return;
    input.placeholder = (await hasBuiltinKey(KEY_SLOTS.jev)) ? JEV_KEY_PLACEHOLDER.saved : JEV_KEY_PLACEHOLDER.unset;
}

/** Show Jev's key box in TauriTavern, and save or delete the key it holds. */
export function wireJevKeyBox() {
    const row = document.getElementById(ROW_ID);
    if (!row || !canKeepBuiltinKeys()) return;
    setShown(row, true);
    paintPlaceholder();

    $(`#${INPUT_ID}`).on('change', async function () {
        const value = String($(this).val()).trim();
        $(this).val('');
        if (!value) return;
        await rememberBuiltinKey(KEY_SLOTS.jev, value);
        await paintPlaceholder();
        if (await hasBuiltinKey(KEY_SLOTS.jev)) {
            log.lifecycle('VectTauri: Jev API key saved.');
        } else {
            toast.error('VectTauri could not save the Jev key. Paste it again to try once more.', 'Key not saved');
        }
    });

    $(`#${CLEAR_ID}`).on('click', async function () {
        if (!(await hasBuiltinKey(KEY_SLOTS.jev))) return;
        const isConfirmed = await confirmPopup([
            { text: 'Delete the saved key?' },
            { text: 'Provider:', name: 'Jev' },
            { text: 'Delete key deletes it. Cancel keeps it.' },
        ], { okButton: 'Delete key', isDestructive: true });
        if (!isConfirmed) return;
        await forgetBuiltinKey(KEY_SLOTS.jev);
        await paintPlaceholder();
    });
}
